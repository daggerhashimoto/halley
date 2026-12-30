"use client";

import { createContext, useContext } from "react";
import { defaultVault, tokenLabel, type VaultConfig } from "@/lib/vaults";

const VaultContext = createContext<VaultConfig>(defaultVault);

export const VaultProvider = VaultContext.Provider;

export function useVault(): VaultConfig {
  return useContext(VaultContext);
}

export function useTokenLabel() {
  const cfg = useVault();
  return (token: string) => tokenLabel(cfg, token);
}
