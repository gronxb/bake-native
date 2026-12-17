import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';

export interface ConfigStat {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface ConfigFs {
  existsSync(path: string): boolean;
  statSync(path: string): Pick<ConfigStat, 'isFile' | 'isDirectory'>;
  lstatSync(path: string): ConfigStat;
  readdirSync(path: string): string[];
  realpathSync(path: string): string;
  readFileSync(path: string, encoding: 'utf8'): string;
  cwd?(): string;
}

export const defaultConfigFs: ConfigFs = {
  existsSync: (path) => existsSync(path),
  statSync: (path) => statSync(path),
  lstatSync: (path) => lstatSync(path),
  readdirSync: (path) => readdirSync(path),
  realpathSync: (path) => realpathSync(path),
  readFileSync: (path, encoding) => readFileSync(path, encoding),
  cwd: () => process.cwd(),
};
