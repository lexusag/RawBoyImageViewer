import { useState } from 'react';
import { FullMetadata, type MetadataGroup } from '../../imaging/index.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { Button } from '../theme/controls.tsx';
import { Icon } from '../theme/Icon.tsx';
import { Fact, usePhotoFile } from './InfoPanel.tsx';

/** Every tag the file holds, in groups, to search and to copy; read once it is opened. */
export function AllMetadata({ photo }: { photo: BrowsePhoto | null }) {
  const [isOpen, setOpen] = useState(false);
  const groups = usePhotoFile(isOpen ? photo : null, FullMetadata.read);
  return (
    <section>
      <h2 className="rbv-heading">All metadata</h2>
      <div className="rbv-fact"><Button onClick={() => setOpen(!isOpen)}>{isOpen ? 'Hide all metadata' : 'Show all metadata'}</Button></div>
      {isOpen && groups && <Groups groups={groups} />}
    </section>
  );
}

function Groups({ groups }: { groups: readonly MetadataGroup[] }) {
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  if (groups.length === 0) return <dl style={{ margin: 0 }}><Fact label="None">The file has no readable metadata.</Fact></dl>;
  const shown = FullMetadata.filter(groups, query);
  const isSearch = query.trim() !== '';
  const toggle = (name: string) => {
    const now = new Set(closed);
    if (!now.delete(name)) now.add(name);
    setClosed(now);
  };
  return (
    <>
      <label className="rbv-search rbv-tags">
        <Icon name="search" size={14} />
        <input
          placeholder="Search tags" aria-label="Search tags" value={query} spellCheck={false} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault(); // the viewer stays open
            setQuery('');
            e.currentTarget.blur();
          }}
        />
      </label>
      {shown.length === 0 && <dl style={{ margin: 0 }}><Fact label="No match">No tag has “{query}” in its name or value.</Fact></dl>}
      {shown.map(({ name, entries }) => {
        // A search opens every group that matches.
        const isOpen = isSearch || !closed.has(name);
        return (
          <section key={name}>
            <button type="button" className="rbv-tag-group" aria-expanded={isOpen} onClick={() => toggle(name)}>
              <span className="rbv-chevron" aria-hidden="true" aria-expanded={isOpen}><Icon name="chevron" size={10} /></span>{name} ({entries.length})
            </button>
            {isOpen && (
              <dl style={{ margin: 0 }}>
                {entries.map((entry, i) => <Fact key={i} label={entry.name} isLong={entry.value.length > 24}>{entry.value}</Fact>)}
              </dl>
            )}
          </section>
        );
      })}
      <div className="rbv-fact"><Button onClick={() => void navigator.clipboard.writeText(FullMetadata.text(groups)).catch(() => {})}>Copy all</Button></div>
    </>
  );
}
