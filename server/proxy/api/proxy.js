/*
 * Запасной адрес сервера подписки SubLee (Vercel Edge Function).
 * Просто пересылает запросы плагина на основной сервер Cloudflare. Ключей и данных здесь нет: ответ сервера
 * подписан, поэтому прокси не может его подделать. Нужен, если у покупателя недоступен Cloudflare (workers.dev).
 */
export const config = { runtime: 'edge' };

const TARGET = 'https://sublee-license.sublee-server.workers.dev';

export default async function handler(req) {
  const url = new URL(req.url);
  const path = url.searchParams.get('p') || '';
  if (!/^(v1\/(license|deactivate))?$/.test(path)) return new Response('{"error":"not found"}', { status: 404, headers: { 'content-type': 'application/json' } });
  const init = { method: req.method, headers: { 'content-type': 'application/json', 'user-agent': 'SubLee-proxy' } };
  if (req.method === 'POST') init.body = await req.text();
  try {
    const r = await fetch(TARGET + '/' + path, init);
    return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  } catch (e) {
    return new Response('{"error":"Сервер подписки временно недоступен.","code":"server"}', { status: 502, headers: { 'content-type': 'application/json' } });
  }
}
