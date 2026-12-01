const fs = require("fs");
const os = require("os");
const path = require("path");
const simpleGit = require("simple-git");
const core = require("@actions/core");
const findRelevantCommits = require("./genealogist");
const {getJiraIssueKeys} = require("./keys");

let dir, git;

async function commit(message, file = "file.txt") {
    fs.appendFileSync(path.join(dir, file), message + "\n");
    await git.add(file);
    await git.commit(message);
    return (await git.revparse("HEAD")).trim();
}

beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "glix-test-"));
    git = simpleGit({baseDir: dir});
    await git.init(["--initial-branch=main"]);
    await git.addConfig("user.name", "Test");
    await git.addConfig("user.email", "test@example.invalid");
    await git.addConfig("commit.gpgsign", "false");
    await commit("initial commit");
});

afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
});

async function mergeFeatureBranch(featureMessages, mergeMessage) {
    await git.checkoutLocalBranch("feature");
    for (const message of featureMessages) {
        await commit(message);
    }
    await git.checkout("main");
    await commit("fix(MAIN-1): unrelated commit on main", "main.txt");
    await git.merge(["--no-ff", "-m", mergeMessage, "feature"]);
    return (await git.revparse("HEAD")).trim();
}

test('merge commit: evaluates more than 50 commits', async () => {
    const messages = [];
    for (let i = 1; i <= 60; i++) {
        messages.push("fix(FOO-" + i + "): change " + i);
    }
    const mergeId = await mergeFeatureBranch(messages, "Merge branch 'feature'");

    const keys = getJiraIssueKeys(await findRelevantCommits(mergeId, "main", dir));

    expect(keys).toHaveLength(60);
    for (let i = 1; i <= 60; i++) {
        expect(keys).toContain("FOO-" + i);
    }
    expect(keys).not.toContain("MAIN-1");
}, 30000);

test('merge commit: evaluates the PR title (first body line) of the merge commit itself', async () => {
    const mergeId = await mergeFeatureBranch(
        ["fix: no key here"],
        "Merge pull request #1 from org/some-branch\n\nfix(FOO-42): key only in PR title\n\nmentions FOO-43");

    const keys = getJiraIssueKeys(await findRelevantCommits(mergeId, "main", dir));

    expect(keys).toStrictEqual(["FOO-42"]);
});

test('merge commit: evaluates the PR title of nested merge commits', async () => {
    await git.checkoutLocalBranch("feature");
    await git.checkoutLocalBranch("topic");
    await commit("fix: no key here");
    await git.checkout("feature");
    await git.merge(["--no-ff", "-m", "Merge pull request #2 from org/topic\n\nfix(FOO-7): nested PR title\nmentions FOO-8", "topic"]);
    await git.checkout("main");
    await commit("fix(MAIN-1): unrelated commit on main", "main.txt");
    await git.merge(["--no-ff", "-m", "Merge branch 'feature'", "feature"]);
    const mergeId = (await git.revparse("HEAD")).trim();

    const keys = getJiraIssueKeys(await findRelevantCommits(mergeId, "main", dir));

    expect(keys).toStrictEqual(["FOO-7"]);
});

test('merge commit: ignores the body of non-merge commits', async () => {
    const mergeId = await mergeFeatureBranch(
        ["fix(FOO-1): subject\n\nonly mentions FOO-2"],
        "Merge branch 'feature'");

    const keys = getJiraIssueKeys(await findRelevantCommits(mergeId, "main", dir));

    expect(keys).toStrictEqual(["FOO-1"]);
});

test('direct commit on main branch: evaluates the subject only', async () => {
    const commitId = await commit("fix(FOO-1): subject\n\nbody mentions FOO-2");

    const keys = getJiraIssueKeys(await findRelevantCommits(commitId, "main", dir));

    expect(keys).toStrictEqual(["FOO-1"]);
});

test('commit on unmerged feature branch: evaluates all branch commits including the given one', async () => {
    await git.checkoutLocalBranch("feature");
    await commit("fix(FOO-1): first");
    const headId = await commit("fix(FOO-2): second");

    const keys = getJiraIssueKeys(await findRelevantCommits(headId, "main", dir));

    expect(keys.sort()).toStrictEqual(["FOO-1", "FOO-2"]);
});

test('only the first line counts, even without a blank line after it', async () => {
    const mergeId = await mergeFeatureBranch(
        ["fix(FOO-1): subject\nSince FOO-2 we use UTF-8"],
        "Merge pull request #1 from org/some-branch\nfix(FOO-3): PR title\nmentions FOO-4");

    const keys = getJiraIssueKeys(await findRelevantCommits(mergeId, "main", dir));

    expect(keys.sort()).toStrictEqual(["FOO-1", "FOO-3"]);
});

test('direct commit on main branch: only the first line counts without a blank line', async () => {
    const commitId = await commit("fix(FOO-1): subject\nSince FOO-2 we use UTF-8");

    const keys = getJiraIssueKeys(await findRelevantCommits(commitId, "main", dir));

    expect(keys).toStrictEqual(["FOO-1"]);
});

test('commit on unmerged feature branch: ignores main commits made after the fork', async () => {
    await git.checkoutLocalBranch("feature");
    const headId = await commit("fix(FOO-1): on feature");
    await git.checkout("main");
    await commit("fix(MAIN-1): on main after the fork", "main.txt");

    const keys = getJiraIssueKeys(await findRelevantCommits(headId, "main", dir));

    expect(keys).toStrictEqual(["FOO-1"]);
});

describe('shallow clone warning', () => {
    let warning, cloneDir;

    beforeEach(() => {
        warning = jest.spyOn(core, "warning").mockImplementation(() => {});
    });

    afterEach(() => {
        warning.mockRestore();
        if (cloneDir) {
            fs.rmSync(cloneDir, {recursive: true, force: true});
            cloneDir = undefined;
        }
    });

    test('warns for a shallow clone', async () => {
        const mergeId = await mergeFeatureBranch(["fix(FOO-1): change"], "Merge branch 'feature'");
        cloneDir = fs.mkdtempSync(path.join(os.tmpdir(), "glix-clone-"));
        await simpleGit().clone("file://" + dir, cloneDir, ["--depth", "1", "--branch", "main"]);

        await findRelevantCommits(mergeId, "main", cloneDir);

        expect(warning).toHaveBeenCalledWith(expect.stringContaining("shallow clone"));
    });

    test('does not warn for a full clone', async () => {
        const commitId = await commit("fix(FOO-1): subject");

        await findRelevantCommits(commitId, "main", dir);

        expect(warning).not.toHaveBeenCalled();
    });
});
