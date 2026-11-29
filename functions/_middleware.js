export async function onRequest(context) {
  const url = new URL(context.request.url);

  // 1. Pass-through backend API requests directly to Pages Functions
  if (url.pathname.startsWith("/api/")) {
    return context.next();
  }

  // 2. Clean URLs for Pustaka PDF Sumber
  if (url.pathname === "/sumber" || url.pathname === "/sumber/" || url.pathname === "/pustaka" || url.pathname === "/pustaka/") {
    return context.env.ASSETS.fetch(new Request(new URL("/sumber.html", url)));
  }

  // 3. Clean URLs for Exam Tabs & Views without #
  const cleanTabs = ["/simulasi", "/peringkat", "/riwayat", "/analitik", "/pengaturan", "/konfirmasi", "/hasil"];
  if (cleanTabs.includes(url.pathname) || cleanTabs.some(t => url.pathname === t + "/")) {
    return context.env.ASSETS.fetch(new Request(new URL("/index.html", url)));
  }

  return context.next();
}
