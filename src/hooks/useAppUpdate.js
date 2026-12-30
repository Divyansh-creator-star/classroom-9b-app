import { useCallback, useEffect, useState } from "react";
import {
  applyAppUpdate,
  fetchLatestBuildInfo,
  getStoredBuildVersion,
  setStoredBuildVersion,
} from "../lib/appUpdate";

export function useAppUpdate(pollIntervalMs = 60000) {
  const [latestBuild, setLatestBuild] = useState(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);

  const checkForUpdate = useCallback(async () => {
    setChecking(true);
    try {
      const info = await fetchLatestBuildInfo();
      const remoteVersion = String(info?.version || "").trim();
      if (!remoteVersion) return false;

      setLatestBuild(info);
      const knownVersion = getStoredBuildVersion();

      if (!knownVersion) {
        setStoredBuildVersion(remoteVersion);
        setUpdateAvailable(false);
        return false;
      }

      const hasNewVersion = knownVersion !== remoteVersion;
      setUpdateAvailable(hasNewVersion);
      return hasNewVersion;
    } catch {
      return false;
    } finally {
      setChecking(false);
    }
  }, []);

  const performUpdate = useCallback(async () => {
    setUpdating(true);
    await applyAppUpdate(latestBuild?.version);
  }, [latestBuild]);

  useEffect(() => {
    checkForUpdate();

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        checkForUpdate();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    const timer = window.setInterval(checkForUpdate, pollIntervalMs);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearInterval(timer);
    };
  }, [checkForUpdate, pollIntervalMs]);

  return {
    latestBuild,
    updateAvailable,
    checking,
    updating,
    checkForUpdate,
    performUpdate,
  };
}
