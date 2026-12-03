import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { supportsBrowserSolveSync } from '../lib/browserSolveSync';
import { SOLVE_HISTORY_LIMIT, SOLVE_HISTORY_URL } from '../lib/solveHistory';
import { useStore } from '../state/store';
import { colors } from '../theme';
import { Button, s } from './ui';

export function SolveHistorySync() {
  const { browserSolveSync } = useStore();
  const [setup, setSetup] = useState(false);
  if (!supportsBrowserSolveSync()) {
    return <Text style={s.meta}>LeetPing automatically saves your recent Accepted submissions. Auto-plan checks the chosen topic before adding questions.</Text>;
  }
  if (browserSolveSync === 'synced') {
    return <Text style={[s.meta, { color: colors.good }]}>Browser sync is active. Auto-plan refreshes your solved list before choosing questions.</Text>;
  }
  if (browserSolveSync === 'signed-out' || browserSolveSync === 'wrong-account') {
    return (
      <View style={{ gap: 8 }}>
        <Text style={s.meta}>Sign in to the same LeetCode account in this browser. LeetPing checks again when you return.</Text>
        <Button kind="ghost" label="Open LeetCode" onPress={() => Linking.openURL('https://leetcode.com/')} />
      </View>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.meta}>{browserSolveSync === 'failed'
        ? 'The browser companion could not read your solve list. Check that you’re signed in to LeetCode, then try Auto-plan again.'
        : 'Set up the browser companion once to sync your full Accepted history automatically.'}</Text>
      <Button kind="ghost" label={setup ? 'Hide browser setup' : 'Set up automatic sync'} onPress={() => setSetup((visible) => !visible)} />
      {setup ? (
        <>
          <Text style={s.meta}>Download and unzip the companion. In Chrome or Edge, open the Extensions page, enable Developer mode, and choose Load unpacked. Select the leetping-solve-sync folder, then reload LeetPing.</Text>
          <Button label="Download browser companion" onPress={() => Linking.openURL('https://leetping.vercel.app/leetping-solve-sync.zip')} />
        </>
      ) : null}
    </View>
  );
}

export function SolveHistoryImport({ username }: { username: string }) {
  const { importSolveHistory } = useStore();
  const [expanded, setExpanded] = useState(false);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const choose = async () => {
    setReading(true);
    setMessage(undefined);
    try {
      const result = await getDocumentAsync({ base64: false, copyToCacheDirectory: true });
      if (result.canceled) return;
      const [asset] = result.assets;
      const file = asset.file ?? new File(asset.uri);
      if (file.size > SOLVE_HISTORY_LIMIT) throw new Error('This history file is too large.');
      const count = importSolveHistory(await file.text(), username);
      setMessage({ text: `Imported ${count} ${count === 1 ? 'accepted problem' : 'accepted problems'}.` });
    } catch (error) {
      setMessage({ error: true, text: error instanceof Error ? error.message : 'Could not read that file.' });
    } finally {
      setReading(false);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <Button kind="ghost" label={expanded ? 'Hide import instructions' : 'Import solve history'} onPress={() => setExpanded((visible) => !visible)} />
      {expanded ? (
        <>
          <Text style={s.meta}>Open the history page in a browser where you’re signed in to LeetCode as @{username}. Save the page as a JSON file (Ctrl+S on Windows), then select it here. LeetPing stores the solved question IDs on this device.</Text>
          <Button kind="ghost" label="Open LeetCode history" onPress={() => {
            Linking.openURL(SOLVE_HISTORY_URL).catch(() => setMessage({ error: true, text: 'The history page could not be opened.' }));
          }} />
          <Button label="Choose JSON file" onPress={choose} loading={reading} />
        </>
      ) : null}
      {message ? <Text accessibilityLiveRegion="polite" style={[s.meta, { color: message.error ? colors.danger : colors.good }]}>{message.text}</Text> : null}
    </View>
  );
}
