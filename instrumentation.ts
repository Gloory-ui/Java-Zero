// Выполняется один раз при запуске сервера Next.js
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (!process.env.DATABASE_URL?.trim()) return;
  // По умолчанию обновляем каталог в production или по явному флагу XP_CATALOG_SYNC=1
  if (process.env.NODE_ENV !== "production" && process.env.XP_CATALOG_SYNC !== "1") return;
  if (process.env.XP_CATALOG_SYNC === "0") return;

  const { syncXpCatalog } = await import("@/lib/game/xp-catalog-sync");
  syncXpCatalog()
    .then((n) => console.log(`xp_catalog: ${n} строк`))
    .catch((e: unknown) => console.error("xp_catalog: не обновлён", e));
}
