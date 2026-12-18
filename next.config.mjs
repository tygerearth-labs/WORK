/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  // Next 16 memblokir "dev resource" (HMR, font, payload hydration dev) dari host
  // yang tidak dikenal — ini membuat halaman TIDAK ter-hydrate bila dibuka via
  // 127.0.0.1 atau via host preview. Izinkan localhost + host preview sandbox.
  allowedDevOrigins: ['localhost', '127.0.0.1', '*.space-z.ai'],
}

export default nextConfig
