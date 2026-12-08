import { useEffect, useState } from 'react';
import { RadioCabinet } from './components/RadioCabinet';
import { StatusPage } from './components/StatusPage';

const isStatus = () => window.location.hash === '#status';

export default function App() {
  const [status, setStatus] = useState(isStatus);
  useEffect(() => {
    const on = () => setStatus(isStatus());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  if (status) {
    return <StatusPage lang={localStorage.getItem('amma-radio:lang') === 'te' ? 'te' : 'en'} />;
  }
  return <RadioCabinet />;
}
