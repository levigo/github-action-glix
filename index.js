const core = require("@actions/core");
const findRelevantCommits = require("./genealogist");
const {getJiraIssueKeys} = require("./keys");

let baseDir, commitId, mainBranch;
(async () => {
    try {
        commitId = core.getInput("commitId");
        mainBranch = core.getInput("mainBranch");
        baseDir = core.getInput("baseDir");

        const commitMessages = await findRelevantCommits(commitId, mainBranch, baseDir);
        const jiraIssueKeys = getJiraIssueKeys(commitMessages).join(',');
        core.info("Found the following JIRA issue keys: " + jiraIssueKeys);
        core.setOutput('issueKeys', jiraIssueKeys);
    } catch (error) {
        core.setFailed(error.message);
    }
})();
