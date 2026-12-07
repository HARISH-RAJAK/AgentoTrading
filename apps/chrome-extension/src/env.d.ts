/// <reference types="vite/client" />

declare namespace chrome {
  namespace runtime {
    const onInstalled: {
      addListener(callback: () => void): void;
    };
  }
  namespace tabs {
    function query(
      queryInfo: { active?: boolean; currentWindow?: boolean },
      callback: (tabs: Array<{ url?: string }>) => void,
    ): void;
  }
}
