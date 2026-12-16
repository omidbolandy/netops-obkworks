const LOGIN_JSON_CONTENT_TYPE = /^[\t ]*application\/json[\t ]*(?:;[\t ]*charset[\t ]*=[\t ]*(?:utf-8|"utf-8")[\t ]*)?$/i

export function isSupportedLoginContentType(contentType) {
  return typeof contentType === 'string' && LOGIN_JSON_CONTENT_TYPE.test(contentType)
}
