export interface FileSize {
  file: string;
  lines: number;
}
export interface FunctionSize {
  file: string;
  name: string;
  lines: number;
}
export function measure(dir: string): { files: FileSize[]; functions: FunctionSize[] };
