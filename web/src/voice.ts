import { useEffect, useRef, useState } from 'react';

const Recognition: any = typeof window === 'undefined' ? null : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition);

/** Browser speech recognition set to Indian English, which also copes with Hinglish. */
export function useDictation(onText: (text: string, final: boolean) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const rec = useRef<any>(null);
  const cb = useRef(onText);
  cb.current = onText;
  useEffect(() => () => rec.current?.abort(), []);

  const toggle = () => {
    if (listening) { rec.current?.stop(); return; }
    const r = new Recognition();
    r.lang = 'en-IN';
    r.interimResults = true;
    r.onresult = (e: any) => {
      const text = [...e.results].map((x: any) => x[0].transcript).join('');
      cb.current(text, e.results[e.results.length - 1].isFinal);
    };
    r.onerror = (e: any) => setError(e.error === 'not-allowed' ? 'Allow the microphone in your browser to speak your order.' : e.error === 'no-speech' ? 'I did not hear anything. Try again.' : 'Voice input stopped working. Type instead.');
    r.onend = () => setListening(false);
    rec.current = r;
    setError('');
    speechSynthesis?.cancel();
    r.start();
    setListening(true);
  };
  return { supported: !!Recognition, listening, error, toggle };
}

export function speak(text: string) {
  if (!('speechSynthesis' in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/₹\s?([\d,]+)/g, '$1 rupees').replace(/×/g, ''));
  u.lang = 'en-IN';
  u.voice = speechSynthesis.getVoices().find((v) => v.lang === 'en-IN') ?? null;
  speechSynthesis.speak(u);
}
