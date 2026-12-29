import { IGitResult } from 'dugite'
import { AccessDenied, FileNotFound, LockedByAnotherProcess } from '@smartbear/git-en-boite-core'

export class GitCommandError extends Error {
  static for(cmd: string, args: string[], result: IGitResult): AccessDenied | GitCommandError {
    if (result.stderr.match(/terminal prompts disabled/)) {
      return new AccessDenied('The server asked for authentication.')
    }
    if (result.stderr.match(/SAML SSO(.|\s)*URL returned error: 403/)) {
      return new AccessDenied('Please enable SSO for your token.')
    }
    if (result.stderr.match(/Authentication failed|Invalid username or (password|token)/)) {
      return new AccessDenied('The server rejected the credentials.')
    }
    if (result.stderr.match(/Permission to (.*) denied|The requested URL returned error: 403/)) {
      return new AccessDenied('The credentials do not have permission to access this repository.')
    }
    if (
      result.stderr.match(
        /Another git process seems to be running in this repository|shallow file has changed since we read it/
      )
    ) {
      return new LockedByAnotherProcess()
    }
    if (result.stderr.match(/path (.*) does not exist/)) {
      return new FileNotFound(`Could not find file`)
    }

    return new this(result.stderr, cmd, args, result)
  }

  constructor(
    message: string,
    public readonly cmd?: string,
    public readonly args?: string[],
    public readonly result?: IGitResult
  ) {
    super(message)
  }
}
