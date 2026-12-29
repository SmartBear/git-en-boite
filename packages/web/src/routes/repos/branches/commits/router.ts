import { Application } from '@smartbear/git-en-boite-core'
import Router from '@koa/router'

import create from './create'
import { buildHandlers } from '../../../../build_handlers'

export default (app: Application, parentRouter: Router): Router =>
  new Router().use(...buildHandlers([create], app, parentRouter))
