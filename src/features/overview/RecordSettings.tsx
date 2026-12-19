import { Switch } from '@bhramastra/ui';
import { useEffect, useState } from 'react';
import {
  RECORDER_PREFS_KEY,
  otherSitesOn,
  parseRecorderPrefs,
  readRecorderPrefs,
  saveRecorderPrefs,
  unsureClicksOn,
} from '../../shared/recorderPrefs';

function SettingRow({ id, testId, title, hint, checked, onChange }: { id: string; testId: string; title: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p id={id} className="m-0 text-[13px] font-medium text-text">{title}</p>
        <p className="m-0 mt-0.5 text-[12px] text-muted">{hint}</p>
      </div>
      <Switch aria-labelledby={id} data-testid={testId} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** How the recorder behaves. The page being recorded follows a change at once; no restart is needed. */
export function RecordSettings() {
  const [unsure, setUnsure] = useState(true);
  const [otherSites, setOtherSites] = useState(otherSitesOn({}));
  useEffect(() => {
    let alive = true;
    const apply = (prefs: ReturnType<typeof parseRecorderPrefs>) => {
      setUnsure(unsureClicksOn(prefs));
      setOtherSites(otherSitesOn(prefs));
    };
    void readRecorderPrefs().then((prefs) => alive && apply(prefs));
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes[RECORDER_PREFS_KEY]) apply(parseRecorderPrefs(changes[RECORDER_PREFS_KEY].newValue));
    };
    const events = typeof chrome === 'undefined' ? undefined : chrome.storage?.onChanged;
    events?.addListener(onChanged);
    return () => {
      alive = false;
      events?.removeListener(onChanged);
    };
  }, []);
  return (
    <div className="flex flex-col gap-3">
      <SettingRow
        id="pref-unsure-label"
        testId="pref-unsure-clicks"
        title="Record clicks with no visible effect"
        hint="Toggles, rows, icons and clicks that only send analytics. They are marked Unsure, and you can delete them together."
        checked={unsure}
        onChange={(on) => {
          setUnsure(on);
          void saveRecorderPrefs({ recordUnsureClicks: on });
        }}
      />
      <SettingRow
        id="pref-other-sites-label"
        testId="pref-other-sites"
        title="Keep recording when the tab goes to another site"
        hint="Pages of other sites are recorded too, and each one can be stopped while you record. Sign-in and payment pages are always recorded."
        checked={otherSites}
        onChange={(on) => {
          setOtherSites(on);
          void saveRecorderPrefs({ recordOtherSites: on });
        }}
      />
    </div>
  );
}
