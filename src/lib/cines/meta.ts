export type CarteleraMeta = {
  actualizado?: string;
  fechas?: string[];
};

export async function getCarteleraMeta(): Promise<CarteleraMeta | null> {
  const response = await fetch(`/cartelera/meta.json`, { cache: "no-store" });
  if (!response.ok) return null;
  try {
    return (await response.json()) as CarteleraMeta;
  } catch {
    return null;
  }
}
