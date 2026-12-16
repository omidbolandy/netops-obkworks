import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

function developmentVisualPreview() {
  return {
    name: 'obk-development-visual-preview',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
        if (pathname !== '/__ui-preview' && pathname !== '/__ui-preview/') {
          next()
          return
        }

        response.statusCode = 200
        response.setHeader('Content-Type', 'text/html; charset=utf-8')
        response.setHeader('Cache-Control', 'no-store')
        response.setHeader('X-Robots-Tag', 'noindex, nofollow')
        response.end(`<!doctype html>
<html lang="en" dir="ltr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>obk NetOps · Development Visual Preview</title>
  </head>
  <body>
    <div id="preview-app"></div>
    <script type="module" src="/src/dev-preview/main.js"></script>
  </body>
</html>`)
      })
    },
  }
}

function loadLocalHttpsConfig() {
  const localAppData = process.env.LOCALAPPDATA
  if (!localAppData) {
    throw new Error('LOCALAPPDATA is required to run Vite with local HTTPS.')
  }

  const certificateDirectory = path.join(localAppData, 'obk-netops', 'certs')
  const readCertificateFile = (fileName) => {
    const filePath = path.join(certificateDirectory, fileName)
    try {
      return readFileSync(filePath)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown read error'
      throw new Error(`Unable to read local HTTPS file "${fileName}": ${reason}`)
    }
  }

  return {
    cert: readCertificateFile('localhost.pem'),
    key: readCertificateFile('localhost-key.pem'),
  }
}

export default defineConfig(({ command }) => {
  const config = {
    envPrefix: 'VITE_',
    plugins: [
      vue(),
      tailwindcss(),
    ],
  }

  if (command === 'serve') {
    config.plugins.push(developmentVisualPreview())
    config.server = {
      host: 'localhost',
      port: 5173,
      strictPort: true,
      https: loadLocalHttpsConfig(),
      proxy: {
        '/api': {
          target: process.env.API_PROXY_TARGET || 'http://127.0.0.1:3000',
          changeOrigin: true,
        },
      },
    }
  }

  return config
})