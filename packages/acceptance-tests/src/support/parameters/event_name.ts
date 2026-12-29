import { defineParameterType } from '@cucumber/cucumber'
import { DomainEvents, EventName } from '@smartbear/git-en-boite-core'

defineParameterType({
  name: 'EventName',
  regexp: new RegExp(`"(${DomainEvents.names.join('|')})" event`),
  transformer: (value) => value as EventName,
})
