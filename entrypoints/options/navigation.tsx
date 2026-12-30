import React, { useEffect, useState } from 'react';

const SECTIONS = [
  ['checking', 'Checking'],
  ['appearance', 'Appearance & keyboard'],
  ['dictionary-sites', 'Dictionary & websites'],
  ['support', 'Backup, support & privacy'],
] as const;

function useActiveSection(): string {
  const [active, setActive] = useState<string>('checking');
  useEffect(() => {
    const sections = document.querySelectorAll<HTMLElement>('.settings-section');
    function update(): void {
      const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
      let current = 'checking';
      for (const section of sections) {
        if (window.scrollY <= 0 || (!atEnd && section.getBoundingClientRect().top > 80)) break;
        current = section.id;
      }
      setActive(current);
    }
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return active;
}

// Only search labels and help text. Dictionary entries and website lists can be large and are personal.
function findSettings(query: string): HTMLElement[] {
  const terms = query.trim().toLowerCase().replaceAll('color', 'colour').split(/\s+/u);
  const headings = document.querySelectorAll<HTMLElement>('.settings-section :is(h3,h4)');
  const titles: HTMLElement[] = [];
  const descriptions: HTMLElement[] = [];
  for (const heading of headings) {
    const title = heading.textContent.toLowerCase();
    if (terms.every((term) => title.includes(term))) {
      titles.push(heading);
      continue;
    }
    const description = heading.nextElementSibling?.matches('.muted') ? heading.nextElementSibling.textContent : '';
    const label = heading.closest('.card')?.querySelector('label:has(select)')?.textContent ?? '';
    const text = `${title} ${description} ${label}`.toLowerCase();
    if (terms.every((term) => text.includes(term))) descriptions.push(heading);
  }
  return [...titles, ...descriptions];
}

/** Jump to a matched setting without remounting forms or dropping unsaved changes. */
export function SettingsNavigation(): React.JSX.Element {
  const active = useActiveSection();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<HTMLElement[]>([]);

  function search(value: string): void {
    setQuery(value);
    setResults(value.trim() === '' ? [] : findSettings(value));
  }

  function jump(heading: HTMLElement): void {
    const details = heading.closest('details');
    if (details) details.open = true;
    search('');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'center' });
  }

  return (
    <nav className="settings-nav" aria-label="Settings sections">
      <input type="search" aria-label="Search settings" placeholder="Search settings" value={query}
        onChange={(event) => search(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && results[0]) jump(results[0]);
          if (event.key === 'Escape') search('');
        }} />
      {query.trim() !== '' ? (
        <div className="settings-results">
          <p className="muted" role="status">{results.length === 0 ? 'No matching settings' :
            `${results.length} matching setting${results.length === 1 ? '' : 's'}`}</p>
          {results.map((heading) => (
            <button key={heading.textContent} type="button" onClick={() => jump(heading)}>{heading.textContent}</button>
          ))}
        </div>
      ) : SECTIONS.map(([id, label]) => (
        <a key={id} href={`#${id}`} aria-current={active === id ? 'location' : undefined}>{label}</a>
      ))}
    </nav>
  );
}
