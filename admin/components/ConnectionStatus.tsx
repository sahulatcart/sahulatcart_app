'use client';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { WifiOff } from 'lucide-react';
import { keepAskingForPages, useConnection, userActed, waiting } from '../lib/connection';

/** Answers a click at once: a line along the top until the next page is there, and a word about slow internet when it is that. */
export default function ConnectionStatus() {
  const pathname = usePathname();
  const slow = useConnection() === 'slow';
  const [going, setGoing] = useState(false);
  const arrived = useRef(() => {});
  useEffect(() => { userActed(); arrived.current(); setGoing(false); }, [pathname]);
  useEffect(keepAskingForPages, []);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      userActed();
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.target || a.hasAttribute('download') || a.origin !== window.location.origin || a.pathname === window.location.pathname) return;
      arrived.current();
      arrived.current = waiting();
      setGoing(true);
    };
    document.addEventListener('click', onClick, true); // before Next's own handler
    document.addEventListener('keydown', userActed, true);
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('keydown', userActed, true); };
  }, []);
  return (
    <>
      {going && <div className="nav-progress" aria-hidden />}
      {slow && <div className="toast info"><WifiOff aria-hidden /><span>Your internet is slow, so this takes longer. Please wait.</span></div>}
    </>
  );
}
