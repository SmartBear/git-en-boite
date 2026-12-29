import fs from 'fs'
import {
  AccessDenied,
  Author,
  BranchName,
  CommitMessage,
  CommitName,
  Email,
  FileContent,
  FilePath,
  GitFile,
  InvalidRepoUrl,
  LocalClone,
  LocalClones,
  NameOfPerson,
  PendingCommitRef,
  RemoteUrl,
  RepoId,
  UnknownValue,
} from '@smartbear/git-en-boite-core'
import { Dispatch } from '@smartbear/git-en-boite-message-dispatch'
import { assertThat, equalTo, fulfilled, instanceOf, matchesPattern, promiseThat, rejected } from 'hamjest'
import path from 'path'
import { dirSync } from 'tmp'
import { v4 as uuid } from 'uuid'

import { Commit, GetRefs, LocalCommitRef, RepoProtocol } from '..'
import { createBareRepo as createOriginRepo } from '../bare_repo'
import { GitDirectory } from '../git_directory'
import { runGitHttpServer } from '../test/run_git_http_server'

export const verifyLocalCloneContract = (makeLocalClones: () => LocalClones): void => {
  const branchName = BranchName.of('main')
  let root: string
  let repoPath: string
  let localClone: LocalClone

  beforeEach(async () => {
    root = path.resolve(dirSync().name, uuid())
    fs.mkdirSync(root)
    repoPath = path.resolve(root, 'a-repo-id')
    const localClones = makeLocalClones()
    localClone = await localClones.createNew(repoPath)
  })

  afterEach(function () {
    if (this.currentTest.state === 'failed' && this.currentTest.err)
      this.currentTest.err.message = `\nFailed using tmp directory:\n${root}\n${this.currentTest.err?.message}`
  })

  describe('setting origin', () => {
    const originId = RepoId.of('origin')

    beforeEach(async () => {
      const origin = await createOriginRepo(path.resolve(root, originId.value))
      await origin(Commit.toCommitRef(LocalCommitRef.forBranch(branchName)))
    })

    const remoteUrl = runGitHttpServer(() => root, {
      authenticate: ({ repo }) =>
        new Promise<void>((resolve, reject) => (repo.match(/private/) ? reject('Access denied') : resolve())),
    })

    it('succeeds for a valid remoteUrl', async () => {
      await promiseThat(localClone.setOriginTo(remoteUrl(originId)), fulfilled())
    })

    it("fails for a repo that doesn't exist", async () => {
      await promiseThat(
        localClone.setOriginTo(remoteUrl(RepoId.of('does-not-exist'))),
        rejected(instanceOf(InvalidRepoUrl))
      )
    })

    it('fails for invalid credentials', async () => {
      await promiseThat(localClone.setOriginTo(remoteUrl(RepoId.of('private'))), rejected(instanceOf(AccessDenied)))
    })
  })

  describe('getting origin', () => {
    const originId = RepoId.of('origin')

    beforeEach(async () => {
      const origin = await createOriginRepo(path.resolve(root, originId.value))
      await origin(Commit.toCommitRef(LocalCommitRef.forBranch(branchName)))
    })

    const remoteUrl = runGitHttpServer(() => root, {
      authenticate: () => Promise.resolve(),
    })

    it('returns an UnknownValue for a repo that has not yet been connected', async () => {
      await promiseThat(localClone.getOrigin(), fulfilled(new UnknownValue()))
    })
    it('returns a the RemoteUrl for a repo that has been connected', async () => {
      await localClone.setOriginTo(remoteUrl(originId))
      await promiseThat(localClone.getOrigin(), fulfilled(RemoteUrl.of(remoteUrl(originId).value)))
    })
  })

  describe('fetching commits', () => {
    context('from an origin repo with commits on the main branch', () => {
      const repoId = RepoId.of('a-repo')
      let latestCommit: CommitName

      beforeEach(async () => {
        const origin = await createOriginRepo(path.resolve(root, repoId.value))
        await origin(Commit.toCommitRef(LocalCommitRef.forBranch(branchName)))
        latestCommit = (await origin(GetRefs.all())).forBranch(branchName).revision
      })

      const remoteUrl = runGitHttpServer(() => root, {
        authenticate: ({ repo }) =>
          new Promise<void>((resolve, reject) => (repo.match(/private/) ? reject('Access denied') : resolve())),
      })

      it('fetches commits from the origin repo', async () => {
        await localClone.setOriginTo(remoteUrl(repoId))
        await localClone.fetch()
        const refs = await localClone.getRefs()
        const ref = refs.find((ref) => ref.isRemote)
        await assertThat(ref.revision, equalTo(latestCommit))
      })
    })
  })

  describe('committing', () => {
    it('commits a new file to a branch', async () => {
      const file = new GitFile(new FilePath('a.feature'), new FileContent('Feature: A'))
      const author = new Author(new NameOfPerson('Bob'), new Email('bob@example.com'))
      const commitRef = LocalCommitRef.forBranch(branchName)
      const message = CommitMessage.of('a message')
      await localClone.commit(commitRef, [file], author, message)
      const backDoor = new GitDirectory(repoPath)
      const result = await backDoor.exec('ls-tree', [branchName.value, '--name-only'])
      assertThat(result.stdout, matchesPattern(file.path.value))
    })
  })

  describe('pushing', () => {
    let originUrl: RemoteUrl
    let origin: Dispatch<RepoProtocol>
    beforeEach(async () => {
      originUrl = RemoteUrl.of(path.resolve(root, 'a-remote-repo-id'))
      origin = await createOriginRepo(originUrl.value)
      const commitRef = LocalCommitRef.forBranch(branchName)
      await origin(Commit.toCommitRef(commitRef))
    })

    it('pushes a commit to a remote branch', async () => {
      await localClone.setOriginTo(originUrl)
      await localClone.fetch()
      const file = new GitFile(new FilePath('a.feature'), new FileContent('Feature: A'))
      const author = new Author(new NameOfPerson('Bob'), new Email('bob@example.com'))
      const commitRef = PendingCommitRef.forBranch(branchName)
      const message = CommitMessage.of('a message')
      await localClone.commit(commitRef, [file], author, message)
      await localClone.push(commitRef)
      const { revision: commitName } = (await localClone.getRefs()).forBranch(branchName)
      const { revision: originCommitName } = (await origin(GetRefs.all())).forBranch(branchName)
      await assertThat(originCommitName, equalTo(commitName))
    })
  })

  describe('showing file content', () => {
    let originUrl: RemoteUrl
    let origin: Dispatch<RepoProtocol>

    const fileContent = new FileContent('Feature: A')
    const location = new FilePath('a.feature')
    const file = new GitFile(location, fileContent)

    beforeEach(async () => {
      originUrl = RemoteUrl.of(path.resolve(root, 'a-remote-repo-id'))
      origin = await createOriginRepo(originUrl.value)
      const commitRef = LocalCommitRef.forBranch(branchName)
      await origin(Commit.toCommitRef(commitRef).withFiles([file]))
      await localClone.setOriginTo(originUrl)
      await localClone.fetch()
    })

    it('returns a FileContent for a ref and a location', async () => {
      const revision = (await localClone.getRefs()).forBranch(branchName).revision
      await assertThat(await localClone.showFile(revision, location), equalTo(fileContent))
    })
  })

  // describe(GetRefs.name, () => {
  //   context('with an origin repo with commits on master', () => {
  //     let originUrl: string

  //     beforeEach(async () => {
  //       originUrl = path.resolve(root, 'remote', 'a-repo-id')
  //       const origin = await nonBareRepoFactory.open(originUrl)
  //       await origin(Commit)
  //     })

  //     context('and the repo has been fetched', () => {
  //       let git: Dispatch<Protocol>

  //       beforeEach(async () => {
  //         git = await factory.open(path.resolve(root, 'a-repo-id'))
  //         await git(SetOrigin.toUrl(originUrl))
  //         await git(Fetch.fromOrigin())
  //       })

  //       it('returns a Ref for the remote master branch', async () => {
  //         const refs = await git(GetRefs.all())
  //         assertThat(refs, hasItem(hasProperty('isRemote', truthy())))
  //         const ref = refs.find(ref => ref.isRemote)
  //         assertThat(ref.revision, matchesPattern(SHA1_PATTERN))
  //         assertThat(ref.isRemote, truthy())
  //         assertThat(ref.branchName, equalTo('master'))
  //       })
  //     })
  //   })
  // })
}
