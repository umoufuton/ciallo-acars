import { useEffect } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Sidebar } from '@/components/Sidebar';
import { TitleBar } from '@/components/TitleBar';
import { HomePage } from '@/pages/HomePage';
import { AcarsPage } from '@/pages/AcarsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { useSimConnectStore } from '@/stores/simconnect';
import { useFlightStore } from '@/stores/flight';
import './App.css';

function App() {
  const initSimListeners = useSimConnectStore((state) => state.initListeners);
  const initFlightListeners = useFlightStore((state) => state.initListeners);

  useEffect(() => {
    initSimListeners();
    initFlightListeners();
  }, [initSimListeners, initFlightListeners]);

  return (
    <BrowserRouter>
      <div className="flex flex-col h-screen overflow-hidden">
        <TitleBar />
        <div className="flex flex-1 overflow-hidden">
          <Sidebar />
          <main className="flex-1 overflow-y-auto bg-[#f5f6f7]">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/acars" element={<AcarsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </main>
        </div>
      </div>
    </BrowserRouter>
  );
}

export default App;
