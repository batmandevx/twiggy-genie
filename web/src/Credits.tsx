import { filePage, licencePage, PHOTOS } from './photos.ts';

export function Credits() {
  return (
    <main className="page credits">
      <a href="/" className="logo" translate="no">twiggy</a>
      <h1>Photo credits</h1>
      <p>These photos show what each dish usually looks like. They come from Wikimedia Commons, are cropped to fit, and are used under the licences below. Go by the listed allergens, not the picture.</p>
      <ul>{Object.entries(PHOTOS).map(([dish, [path, by, licence]]) => <li key={dish}><b>{dish}</b> <a href={filePage(path)}>Photo by {by}</a>, <a href={licencePage(licence)}>{licence}</a></li>)}</ul>
    </main>
  );
}
