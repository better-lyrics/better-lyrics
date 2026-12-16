// The build omits this entry with versions prior to native layout.
declare module "@braccato/core/native" {
  export function enableNativeText(options: {
    wasm: string;
    fonts: { url: string; match?: RegExp; family?: string }[];
    themeFonts?: { fontOrigins: readonly string[]; stylesheetOrigins?: readonly string[] };
    exclude: RegExp;
    onError: (error: unknown) => void;
  }): Promise<void>;
}
