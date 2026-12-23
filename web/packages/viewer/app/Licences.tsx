import { useEffect, useState } from 'react';

/** The licences of what the app is made with. `windows/tools/notices.mjs` writes them into the page of an installer's build. */
export function Licences() {
  const [text, setText] = useState('');
  useEffect(() => {
    void fetch('/notices.txt').then(async (answer) => {
      const found = await answer.text();
      // Tauri answers with the start page where there is no such file.
      setText(found.startsWith('<') ? 'Only installed versions have the list. RawBoy Viewer itself is under the MIT licence.' : found);
    });
  }, []);
  return <pre className="licences" tabIndex={0}>{text}</pre>;
}
