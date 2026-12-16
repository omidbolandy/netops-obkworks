process.env.OBK_NETOPS_TEST_MODE = '1'
process.env.AUTH_RATE_LIMIT_HMAC_KEY = 'ab'.repeat(32)
delete process.env.AUTH_RATE_LIMIT_HMAC_PREVIOUS_KEY
