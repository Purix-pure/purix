export function slug(title: string): string {
  return title.trim().toLowerCase().split(" ").join("-");
}
