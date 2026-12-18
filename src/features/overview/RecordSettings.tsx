import { Switch } from '@bhramastra/ui';
import { useEffect, useState } from 'react';
import { RECORDER_PREFS_KEY, parseRecorderPrefs, readRecorderPrefs, saveRecorderPrefs, unsureClicksOn } from '../../shared/recorderPrefs';

/** How the recorder behaves. The page being recorded follows a change at once; no restart is needed. */
export function RecordSettings() {
  const [unsure, setUnsure] = useState(true);
  useEffect(() => {
    let alive = true;
    void readRecorderPrefs().then((prefs) => alive && setUnsure(unsureClicksOn(prefs)));
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes[RECORDER_PREFS_KEY]) setUnsure(unsureClicksOn(parseRecorderPrefs(changes[RECORDER_PREFS_KEY].newValue)));
    };
    const events = typeof chrome === 'undefined' ? undefined : chrome.storage?.onChanged;
    events?.addListener(onChanged);
    return () => {
      alive = false;
      events?.removeListener(onChanged);
    };
  }, []);
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p id="pref-unsure-label" className="m-0 text-[13px] font-medium text-text">Record clicks with no visible effect</p>
        <p className="m-0 mt-0.5 text-[12px] text-muted">Toggles, rows, icons and clicks that only send analytics. They are marked Unsure, and you can delete them together.</p>
      </div>
      <Switch
        aria-labelledby="pref-unsure-label"
        data-testid="pref-unsure-clicks"
        checked={unsure}
        onCheckedChange={(on) => {
          setUnsure(on);
          void saveRecorderPrefs({ recordUnsureClicks: on });
        }}
      />
    </div>
  );
}
