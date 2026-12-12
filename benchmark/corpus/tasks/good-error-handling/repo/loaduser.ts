declare function fetch(url: string): Promise<{ json(): Promise<unknown> }>;
export async function loadUser(id: string): Promise<unknown> {
  const res = await fetch("https://example.invalid/users/" + id);
  return res.json();
}
