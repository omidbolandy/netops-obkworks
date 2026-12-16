import app from './app.js'
import { config } from './config/env.js'

app.listen(config.port, () => {
  console.info(`obk NetOps API listening on port ${config.port}`)
})
