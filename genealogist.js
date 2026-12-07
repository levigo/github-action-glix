const simpleGit = require("simple-git");
const core = require("@actions/core");
// const debug = require('debug');
// debug.enable('simple-git,simple-git:*');

let git;

/**
 * This will find all relevant commits for a given commitId and return the commit messages of them.
 * The returned message of a commit is its first line; for merge commits the next non-empty line
 * is added, because GitHub puts the PR title there. The rest of the message is ignored, as it
 * usually only mentions other issues.
 * Relevant means one of the following 3:
 * <ul>
 *     <li>a merge-commit: all commits of the feature-branch are searched</li>
 *     <li>a direct commit to the mainBranch: only the commit itself is searched</li>
 *     <li>a commit on a not (yet) merged feature-branch: all commits of the feature-branch are searched</li>
 * </ul>
 *
 * @param commitId
 * @param mainBranch the main branch of the repo, e.g. "master" or "main"
 * @param baseDir the directory for the git repo (optional)
 * @returns {Promise<*[]>}
 */
async function findRelevantCommits(commitId, mainBranch, baseDir) {
    if (!!baseDir) {
        core.debug("Using the following baseDir: " + baseDir);
        const options = {
            baseDir: baseDir
        };
        git = simpleGit(options);
    } else {
        core.debug("Using the default baseDir");
        git = simpleGit();
    }

    if (!mainBranch) {
        mainBranch = "master";
    }
    core.debug("Using the following mainBranch: " + mainBranch);
    await warnIfShallow();
    core.debug("Starting search of relevant parents for the following commit: " + commitId);
    const isMerge = await isMergeCommit(commitId);
    core.debug("Is this a merge commit? " + isMerge);
    let commitMessages;
    if (isMerge) {
        // case: This is a merge commit. If the mainBranch is involved, find all commits that are
        // not on the mainBranch. Else: Use the first parent instead of mainBranch.
        const parentCommits = await getParents(commitId);
        core.debug("Found commits: " + (parentCommits ? parentCommits.length : 0));
        commitMessages = getCommitMessages(parentCommits);
    } else { // else: This is not a merge commit
        const isOnMainBranch = await isOnBranch(commitId, mainBranch);
        core.debug("Is this on the main branch? " + isOnMainBranch);
        if (isOnMainBranch) {
            // case: single commit on main branch --> this is the only relevant commit
            const commitMessage = await getCommitMessage(commitId);
            commitMessages = [commitMessage];
        } else {
            // case: commit on branch != mainBranch -> all commits which are not on mainBranch are relevant
            const parentCommits = await getParents(commitId, mainBranch);
            core.debug("Found commits: " + (parentCommits ? parentCommits.length : 0));
            commitMessages = getCommitMessages(parentCommits);
        }
    }
    return commitMessages;
}

/**
 * Checks if a commit is a merge-commit.
 * This is done by running git show on the commit. As per definition
 * of git show, the 2nd line will start with "Merge:"
 *
 * @param commitId
 * @returns {Promise<boolean>}
 */
async function isMergeCommit(commitId) {
    try {
        let info = await git.revparse(commitId+"^2");
        return !!info;
    } catch (e) {
        return false;
    }
}

/**
 * Gets the ID of the commit where the branch started (for merge-commits): the first parent.
 *
 * @param commitId
 * @returns {Promise<string|undefined>}
 */
async function getBaseId(commitId) {
    try {
        const baseId = await git.revparse(commitId + "^1");
        return baseId.trim() || undefined;
    } catch (e) {
        return undefined;
    }
}

/**
 * Gets all commits reachable from the given commitId but not from the baseId (git log baseId..commitId).
 * If baseId is empty, we try to find the baseId which is only possible for merge-commits.
 * The commitId itself is part of the result (for a merge commit it holds the PR title), and the
 * result is not limited: the caller's checkout must contain enough history (fetch-depth).
 *
 * @param commitId
 * @param baseId
 * @returns {Promise<undefined|{isMerge: boolean, subject: string, body: string[]}[]>}
 */
async function getParents(commitId, baseId) {
    if (!baseId) {
        baseId = await getBaseId(commitId);
    }
    if (!!baseId) {
        core.debug("Searching parents from " + baseId + " to " + commitId);
        // record separator \x1e between commits, unit separator \x1f between fields.
        // %B (raw message) instead of %s/%b: %s joins all lines up to the first blank line.
        const log = await git.raw(["log", "--format=%x1e%P%x1f%B", baseId + ".." + commitId]);
        return log.split("\x1e")
            .filter(record => record.trim().length > 0)
            .map(record => {
                const [parents, message] = record.split("\x1f");
                const lines = splitLines(message);
                return {
                    isMerge: parents.trim().split(/\s+/).length > 1,
                    subject: lines[0],
                    body: lines.slice(1)
                };
            });
    } else {
        return undefined;
    }
}

/**
 * Splits a raw commit message into trimmed lines (handles CRLF).
 *
 * @param message
 * @returns {string[]}
 */
function splitLines(message) {
    return (message || "").split(/\r?\n/).map(line => line.trim());
}

/**
 * Gets the first line of the commit message for a certain (non-merge) commitId
 *
 * @param commitId
 * @returns {Promise<string>}
 */
async function getCommitMessage(commitId) {
    const message = await git.show(["-s", "--format=%B", commitId]);
    return splitLines(message)[0];
}

/**
 * Warns if the repository is a shallow clone: then merge commits may not be recognized (missing
 * parents) and the evaluated range may be truncated, so issue keys can be missing silently.
 */
async function warnIfShallow() {
    try {
        const shallow = await git.revparse(["--is-shallow-repository"]);
        if (shallow.trim() === "true") {
            core.warning("The repository is a shallow clone. Merge commits may not be recognized and "
                + "commits may be missing, so issue keys can be missing. Use a fetch-depth that covers "
                + "all commits of the merged branch, or 0 for the full history.");
        }
    } catch (e) {
        core.debug("Could not check for a shallow repository: " + e.message);
    }
}

/**
 * Gets the relevant part of the commit messages of the given commits: the first line, and for
 * merge commits additionally the next non-empty line (the PR title on GitHub).
 *
 * @param commits
 * @returns {string[]}
 */
function getCommitMessages(commits) {
    if (!commits) {
        return [];
    }
    return commits.map(commit => {
        if (!commit.isMerge) {
            return commit.subject;
        }
        const prTitle = commit.body.find(line => line.length > 0);
        return prTitle ? commit.subject + "\n" + prTitle : commit.subject;
    });
}

/**
 * Checks if a commitId is on the given baseBranch. Only the last 50 commits
 * of the baseBranch are considered.
 *
 * @param commitId
 * @param baseBranch
 * @returns {Promise<boolean>}
 */
async function isOnBranch(commitId, baseBranch) {
    let log = await git.log([baseBranch, "--max-count=50"]);
    log = log.all;
    for (let i = 0; i < log.length; i++) {
        const logElement = log[i];
        if (logElement.hash === commitId) {
            return true;
        }
    }
    return false;
}

module.exports = findRelevantCommits;
