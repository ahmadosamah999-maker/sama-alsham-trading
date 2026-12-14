import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
	// Relative base: the built app works from any folder (GitHub Pages, local server, APK).
	base: "./",
	build: { target: "es2022", sourcemap: true },
	plugins: [
		VitePWA({
			registerType: "autoUpdate",
			includeAssets: ["apple-touch-icon.png"],
			manifest: {
				name: "سما الشام للتداول",
				short_name: "سما الشام",
				description: "تحليل الذهب وإشارات مدروسة مع اختبار تاريخي صادق. تحليل فقط.",
				lang: "ar",
				dir: "rtl",
				theme_color: "#0f1a14",
				background_color: "#0f1a14",
				display: "standalone",
				start_url: "./",
				icons: [
					{ src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
					{ src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
					{ src: "maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
				],
			},
			workbox: {
				// Market data is never cached: a stale price is worse than no price.
				navigateFallbackDenylist: [/^\/fapi/],
				runtimeCaching: [
					{
						urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
						handler: "CacheFirst",
						options: {
							cacheName: "fonts",
							expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
							cacheableResponse: { statuses: [0, 200] },
						},
					},
				],
			},
		}),
	],
});
