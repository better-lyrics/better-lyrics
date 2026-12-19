import { DEFAULT_THEME_FILE } from "@core/lyricsTheme/defaults";
import { getLocalStorage } from "@core/storage";

export interface Theme {
  name: string;
  author: string;
  link?: string;
  /**
   * Path relative to public/css/themes/
   */
  path?: string;
  storeId?: string;
}

interface CustomTheme {
  name: string;
  css: string;
  timestamp: number;
}

const themes: Theme[] = [
  {
    name: "Default",
    author: "BetterLyrics",
    path: DEFAULT_THEME_FILE,
  },
  {
    name: "Material Pulse",
    author: "BetterLyrics",
    path: "MaterialPulse.rics",
    link: "https://github.com/adidotzip/Material3",
  },
  {
    name: "Sunset FM",
    author: "BetterLyrics",
    path: "SunsetFM.rics",
  },
  {
    name: "Spotlight",
    author: "BetterLyrics",
    link: "https://twitter.com/boidushya",
    storeId: "spotlight",
  },
  {
    name: "Even Better Lyrics Plus",
    author: "Noah & BetterLyrics",
    link: "",
    storeId: "eblp",
  },
  {
    name: "Minimal",
    author: "Semicolonhope",
    link: "",
    storeId: "minimal",
  },
  {
    name: "Dynamic Background",
    author: "chengg",
    link: "https://github.com/chengggit/Youtube-Music-Dynamic-Theme",
    storeId: "dynamic-background",
  },
  {
    name: "Apple Music",
    author: "tposejank",
    link: "https://x.com/tposejank",
    storeId: "apple-music",
  },
];

export async function getCustomThemes(): Promise<CustomTheme[]> {
  const result = await getLocalStorage<{ customThemes?: CustomTheme[] }>(["customThemes"]);
  return result.customThemes || [];
}

export async function saveCustomTheme(name: string, css: string): Promise<void> {
  const customThemes = await getCustomThemes();
  const existingIndex = customThemes.findIndex(theme => theme.name === name);

  const newTheme: CustomTheme = {
    name,
    css,
    timestamp: Date.now(),
  };

  if (existingIndex !== -1) {
    customThemes[existingIndex] = newTheme;
  } else {
    customThemes.push(newTheme);
  }

  await chrome.storage.local.set({ customThemes });
}

export async function deleteCustomTheme(name: string): Promise<void> {
  const customThemes = await getCustomThemes();
  const filtered = customThemes.filter(theme => theme.name !== name);
  await chrome.storage.local.set({ customThemes: filtered });
}

export class ThemeNameTakenError extends Error {
  constructor(name: string) {
    super(`Theme "${name}" already exists`);
    this.name = "ThemeNameTakenError";
  }
}

export async function renameCustomTheme(oldName: string, newName: string): Promise<void> {
  const customThemes = await getCustomThemes();
  const theme = customThemes.find(t => t.name === oldName);

  if (!theme) {
    throw new Error(`Theme "${oldName}" not found`);
  }

  const nameExists = customThemes.some(t => t.name === newName && t.name !== oldName);
  if (nameExists) {
    throw new ThemeNameTakenError(newName);
  }

  theme.name = newName;
  theme.timestamp = Date.now();

  await chrome.storage.local.set({ customThemes });
}

export default themes;
