import { defineConfig } from 'vite';

export default defineConfig({
	root: 'client',
	base: './',
	build: {
		outDir: '../dist',
		emptyOutDir: true,
		minify: 'terser',
		sourcemap: false,
		rollupOptions: {
			input: { main: 'client/index.html' }
		}
	},
	resolve: {
		alias: {}
	},
	server: {
		hmr: true,
		open: true
	}
});
