import React, { useState } from 'react';
import ForgeReconciler, { Button, Inline, Stack, Text, Textfield, Heading } from '@forge/react';
import { invoke } from '@forge/bridge';

function App() {
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [other, setOther] = useState('');
  const [result, setResult] = useState('(no result yet)');

  const run = async (fn: string) => {
    setResult('running…');
    try {
      const r = await invoke(fn, { key, value, other });
      setResult(JSON.stringify(r, null, 1));
    } catch (e) {
      setResult(`error: ${String(e)}`);
    }
  };

  return (
    <Stack space="space.150">
      <Heading size="medium">Slipstream spike (temporary)</Heading>
      <Textfield
        placeholder="Issue key (blocker for link)"
        onChange={(e) => setKey(e.target.value)}
      />
      <Textfield
        placeholder="Value: date, sprint id or comment text"
        onChange={(e) => setValue(e.target.value)}
      />
      <Textfield
        placeholder="Other issue key (dependent for link)"
        onChange={(e) => setOther(e.target.value)}
      />
      <Inline space="space.100" shouldWrap>
        <Button onClick={() => run('userSetDue')}>Set due date (as me)</Button>
        <Button onClick={() => run('userComment')}>Comment (as me)</Button>
        <Button onClick={() => run('userMoveSprint')}>Move to sprint (as me)</Button>
        <Button onClick={() => run('userLink')}>Link: key blocks other (as me)</Button>
        <Button onClick={() => run('userTwg')}>Teamwork Graph probe</Button>
      </Inline>
      <Text>{result}</Text>
    </Stack>
  );
}

ForgeReconciler.render(<App />);
