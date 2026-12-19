import {useCallback, useEffect, useState} from 'react';
import {
  getPwaInstallSnapshot,
  initPwaInstallCapture,
  promptPwaInstall,
  subscribePwaInstall,
  type PwaInstallSnapshot,
} from '../lib/pwaInstallManager';

export interface UsePwaInstallResult extends PwaInstallSnapshot {
  install: () => Promise<boolean>;
}

export function usePwaInstall(): UsePwaInstallResult {
  const [snapshot, setSnapshot] = useState<PwaInstallSnapshot>(() => {
    initPwaInstallCapture();
    return getPwaInstallSnapshot();
  });

  useEffect(() => {
    initPwaInstallCapture();
    setSnapshot(getPwaInstallSnapshot());
    return subscribePwaInstall(() => {
      setSnapshot(getPwaInstallSnapshot());
    });
  }, []);

  const install = useCallback(async () => {
    return promptPwaInstall();
  }, []);

  return {
    ...snapshot,
    install,
  };
}
