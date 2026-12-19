// A local readiness check. Never attach the desktop profile to an unrelated server on the same port.
export const dynamic = 'force-dynamic';
export function GET() {
  return new Response(process.env.FR_DESKTOP_INSTANCE, { headers: { 'Cache-Control': 'no-store' } });
}
