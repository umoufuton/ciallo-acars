//! Minimal read-only XPLM ABI. All methods must run on the X-Plane callback thread.
use ciallo_simulator_protocol::DataValue;
use std::ffi::{c_char, c_void, CString};

pub type Handle = *mut c_void;
pub type FlightLoop = unsafe extern "C" fn(f32, f32, i32, Handle) -> f32;
#[repr(C)]
pub struct CreateFlightLoop {
    pub size: i32,
    pub phase: i32,
    pub callback: FlightLoop,
    pub refcon: Handle,
}

pub struct Sdk {
    find: unsafe extern "C" fn(*const c_char) -> Handle,
    types: unsafe extern "C" fn(Handle) -> i32,
    integer: unsafe extern "C" fn(Handle) -> i32,
    float: unsafe extern "C" fn(Handle) -> f32,
    double: unsafe extern "C" fn(Handle) -> f64,
    integers: unsafe extern "C" fn(Handle, *mut i32, i32, i32) -> i32,
    floats: unsafe extern "C" fn(Handle, *mut f32, i32, i32) -> i32,
    bytes: unsafe extern "C" fn(Handle, *mut c_void, i32, i32) -> i32,
    pub create_loop: unsafe extern "C" fn(*mut CreateFlightLoop) -> Handle,
    pub schedule_loop: unsafe extern "C" fn(Handle, f32, i32),
    pub destroy_loop: unsafe extern "C" fn(Handle),
    pub versions: unsafe extern "C" fn(*mut i32, *mut i32, *mut i32),
    pub debug: unsafe extern "C" fn(*const c_char),
    system_path: unsafe extern "C" fn(*mut c_char),
    enable_feature: unsafe extern "C" fn(*const c_char, i32),
}

pub struct DataRef {
    pub name: &'static str,
    handle: Handle,
    kind: i32,
}

impl Sdk {
    #[cfg(windows)]
    pub unsafe fn load() -> Result<Self, String> {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetModuleHandleA(name: *const c_char) -> Handle;
            fn GetProcAddress(module: Handle, name: *const c_char) -> Handle;
        }
        // Resolve only the already-loaded host SDK; never search/load an arbitrary DLL.
        let module = GetModuleHandleA(b"XPLM_64.dll\0".as_ptr().cast());
        if module.is_null() {
            return Err("XPLM_64.dll is not loaded".into());
        }
        macro_rules! symbol {
            ($name:literal, $ty:ty) => {{
                let address = GetProcAddress(module, concat!($name, "\0").as_ptr().cast());
                if address.is_null() {
                    return Err(format!("Missing SDK function {}", $name));
                }
                std::mem::transmute::<Handle, $ty>(address)
            }};
        }
        Ok(Self {
            find: symbol!(
                "XPLMFindDataRef",
                unsafe extern "C" fn(*const c_char) -> Handle
            ),
            types: symbol!("XPLMGetDataRefTypes", unsafe extern "C" fn(Handle) -> i32),
            integer: symbol!("XPLMGetDatai", unsafe extern "C" fn(Handle) -> i32),
            float: symbol!("XPLMGetDataf", unsafe extern "C" fn(Handle) -> f32),
            double: symbol!("XPLMGetDatad", unsafe extern "C" fn(Handle) -> f64),
            integers: symbol!(
                "XPLMGetDatavi",
                unsafe extern "C" fn(Handle, *mut i32, i32, i32) -> i32
            ),
            floats: symbol!(
                "XPLMGetDatavf",
                unsafe extern "C" fn(Handle, *mut f32, i32, i32) -> i32
            ),
            bytes: symbol!(
                "XPLMGetDatab",
                unsafe extern "C" fn(Handle, *mut c_void, i32, i32) -> i32
            ),
            create_loop: symbol!(
                "XPLMCreateFlightLoop",
                unsafe extern "C" fn(*mut CreateFlightLoop) -> Handle
            ),
            schedule_loop: symbol!(
                "XPLMScheduleFlightLoop",
                unsafe extern "C" fn(Handle, f32, i32)
            ),
            destroy_loop: symbol!("XPLMDestroyFlightLoop", unsafe extern "C" fn(Handle)),
            versions: symbol!(
                "XPLMGetVersions",
                unsafe extern "C" fn(*mut i32, *mut i32, *mut i32)
            ),
            debug: symbol!("XPLMDebugString", unsafe extern "C" fn(*const c_char)),
            system_path: symbol!("XPLMGetSystemPath", unsafe extern "C" fn(*mut c_char)),
            enable_feature: symbol!("XPLMEnableFeature", unsafe extern "C" fn(*const c_char, i32)),
        })
    }

    #[cfg(not(windows))]
    pub unsafe fn load() -> Result<Self, String> {
        Err("Plugin host loading currently supports Windows x64".into())
    }

    pub fn log(&self, message: &str) {
        if let Ok(text) = CString::new(format!("[CialloBridge] {message}\n")) {
            unsafe { (self.debug)(text.as_ptr()) }
        }
    }

    pub fn installation_path(&self) -> Option<String> {
        // Native path mode is UTF-8 on Windows too; never decode an ACP path lossily.
        let mut buffer = [0u8; 4096];
        unsafe {
            (self.enable_feature)(b"XPLM_USE_NATIVE_PATHS\0".as_ptr().cast(), 1);
            (self.system_path)(buffer.as_mut_ptr().cast());
        }
        decode_path(&buffer)
    }

    pub fn find(&self, name: &'static str) -> Option<DataRef> {
        let name_c = CString::new(name).ok()?;
        let handle = unsafe { (self.find)(name_c.as_ptr()) };
        if handle.is_null() {
            return None;
        }
        let kind = unsafe { (self.types)(handle) };
        Some(DataRef { name, handle, kind })
    }

    pub fn read(&self, dataref: &DataRef) -> Option<DataValue> {
        // Accessor bits and C signatures are from XPLMDataAccess.h. Prioritize double.
        let h = dataref.handle;
        let t = dataref.kind;
        let value = unsafe {
            if t & 4 != 0 {
                DataValue::Number((self.double)(h))
            } else if t & 2 != 0 {
                DataValue::Number((self.float)(h) as f64)
            } else if t & 1 != 0 {
                DataValue::Number((self.integer)(h) as f64)
            } else if t & 8 != 0 {
                let size = (self.floats)(h, std::ptr::null_mut(), 0, 0);
                DataValue::Array(read_array::<f32>(size, |values| {
                    (self.floats)(h, values.as_mut_ptr(), 0, values.len() as i32)
                })?)
            } else if t & 16 != 0 {
                let size = (self.integers)(h, std::ptr::null_mut(), 0, 0);
                DataValue::Array(read_array::<i32>(size, |values| {
                    (self.integers)(h, values.as_mut_ptr(), 0, values.len() as i32)
                })?)
            } else if t & 32 != 0 {
                let size = (self.bytes)(h, std::ptr::null_mut(), 0, 0);
                DataValue::Text(read_text(size, |bytes| {
                    (self.bytes)(h, bytes.as_mut_ptr().cast(), 0, bytes.len() as i32)
                })?)
            } else {
                return None;
            }
        };
        match &value {
            DataValue::Number(v) if !v.is_finite() => None,
            DataValue::Array(v) if v.iter().any(|n| !n.is_finite()) => None,
            _ => Some(value),
        }
    }
}

// ICAO and aircraft description are identities used by exact-match profiles.
// Never replace invalid bytes or accept a silently truncated identity.
fn read_text(size: i32, read: impl FnOnce(&mut [u8]) -> i32) -> Option<String> {
    const MAX_TEXT_BYTES: usize = 1024;
    if !(1..=(MAX_TEXT_BYTES + 1) as i32).contains(&size) {
        return None;
    }
    let mut storage = [0u8; MAX_TEXT_BYTES + 1];
    let bytes = &mut storage[..size as usize];
    if read(bytes) != size {
        return None;
    }
    let end = bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len());
    if end > MAX_TEXT_BYTES { return None; }
    let text = std::str::from_utf8(&bytes[..end]).ok()?;
    if text.is_empty() || text.chars().any(char::is_control) { return None; }
    Some(text.to_owned())
}

// Aggregate consumers (such as "any landing light") require the entire array.
// Invalid lengths and short reads mean unknown, not a truncated or padded value.
fn read_array<T: Default + Copy + Into<f64>>(size: i32, read: impl FnOnce(&mut [T]) -> i32) -> Option<Vec<f64>> {
    if !(1..=64).contains(&size) { return None; }
    let mut storage = [T::default(); 64];
    let values = &mut storage[..size as usize];
    if read(values) != size { return None; }
    let values: Vec<f64> = values.iter().map(|v| (*v).into()).collect();
    values.iter().all(|v| v.is_finite()).then_some(values)
}

fn decode_path(buffer: &[u8]) -> Option<String> {
    let end = buffer.iter().position(|b| *b == 0)?;
    let path = std::str::from_utf8(&buffer[..end]).ok()?;
    if path.is_empty() || path.chars().any(char::is_control) { return None; }
    Some(path.to_owned())
}

#[cfg(test)]
mod path_tests {
    use super::{decode_path, read_text, read_array};

    #[test]
    fn numeric_arrays_require_complete_bounded_reads_and_preserve_zero() {
        assert_eq!(read_array::<f32>(3, |out| {
            out.copy_from_slice(&[0.0, 10.5, 100.0]); 3
        }), Some(vec![0.0, 10.5, 100.0]));
        assert_eq!(read_array::<i32>(64, |out| {
            out[63] = 1; 64
        }).unwrap()[63], 1.0);
        for size in [-1, 0, 65, i32::MAX] {
            assert!(read_array::<f32>(size, |_| panic!("invalid size must not be read")).is_none());
        }
        for count in [-1, 0, 2, 4, i32::MAX] {
            assert!(read_array::<i32>(3, |out| { out[0] = 1; count }).is_none());
        }
        for value in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            assert!(read_array::<f32>(1, |out| { out[0] = value; 1 }).is_none());
        }
    }

    fn text(bytes: &[u8]) -> Option<String> {
        read_text(bytes.len() as i32, |buffer| {
            buffer.copy_from_slice(bytes);
            bytes.len() as i32
        })
    }

    #[test]
    fn aircraft_identity_is_complete_and_never_lossily_decoded() {
        assert_eq!(text(b"A320\0\0").as_deref(), Some("A320"));
        assert_eq!(text("测试机型".as_bytes()).as_deref(), Some("测试机型"));
        let long_title = "X".repeat(300);
        assert_eq!(text(long_title.as_bytes()), Some(long_title));
        for bytes in [&b"\xff\0"[..], &b"\0"[..], &b"A\nB\0"[..], &b""[..]] {
            assert!(text(bytes).is_none());
        }
        for count in [-1, 0, 3, 5] {
            assert!(read_text(4, |buffer| {
                buffer.copy_from_slice(b"ABC\0");
                count
            }).is_none());
        }
        assert!(read_text(1026, |_| panic!("oversized read must not run")).is_none());
        assert!(text(&vec![b'X'; 1025]).is_none());
        let mut maximum = vec![b'X'; 1024];
        assert_eq!(text(&maximum).unwrap().len(), 1024);
        maximum.push(0);
        assert_eq!(text(&maximum).unwrap().len(), 1024);
    }
    #[test]
    fn native_path_preserves_unicode_and_rejects_invalid_or_unterminated_text() {
        assert_eq!(decode_path("F:/模拟器/X-Plane 12/\0".as_bytes()).as_deref(), Some("F:/模拟器/X-Plane 12/"));
        for bytes in [&b"\0"[..], &b"F:/XP/"[..], &b"\xff\0"[..], &b"F:/XP\n/\0"[..]] {
            assert!(decode_path(bytes).is_none());
        }
    }
}
