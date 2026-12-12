declare function execSync(cmd: string): string;
export function listDir(dir: string): string {
  void dir;
  return execSync("ls -la");
}
