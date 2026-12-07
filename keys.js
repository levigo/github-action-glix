/**
 * Default Regular Expression which will match standard Jira Issue Identifiers. These consist of
 * the following three parts:
 * <ol>
 * <li>A Jira Project identifier, consisting of capital letters only</li>
 * <li>A hyphen character</li>
 * <li>A Jira Issue Number within the Project, which is a positive integer number</li>
 * </ol>
 * Example: <code>GLIX-4711</code>
 * <p>
 * Atlassian mentions the following standard pattern in their documentation:
 *
 * <pre>
 *     ((?&lt;!([A-Z]{1,10})-?)[A-Z]+-\d+)
 * </pre>
 *
 * (Source: <a href=
 * "https://confluence.atlassian.com/stashkb/integrating-with-custom-jira-issue-key-313460921.html">Atlassian</a>)
 * <p>
 * The Pattern uses a look-behind in order to avoid matching other identifiers which look similar,
 * but aren't used for Jira. Examples would be Crucible Review Keys (such as
 * <code>CR-PROJ-1234</code>) or Bamboo build plan IDs which look similar. (Source: <a href=
 * "https://community.atlassian.com/t5/Bitbucket-questions/Regex-pattern-to-match-JIRA-issue-key/qaq-p/233319">Atlassian</a>)
 * <p>
 * We use a slightly modified version which has the following additions:
 * <ol>
 * <li>It employs a lookahead at the end to ensure that the Issue ID is properly terminated. If
 * there are any characters after the Issue ID, they must be whitespace or certain punctuation
 * characters.</li>
 * <li>It requires the first digit to be non-zero. This has two effects:
 * <ol>
 * <li>It will not match the invalid issue key that has 0 as its only digit (e.g.
 * <code>GLIX-0</code>)</li>
 * <li>It will not accept leading zeroes (e.g. <code>GLIX-007</code> as opposed to
 * <code>GLIX-7</code>)</li>
 * </ol>
 * </li>
 * </ol>
 */
const defaultPattern = "((?<!([A-Z]{1,10})-?)[A-Z]+-[1-9]\\d*(?![^\\s:.,;!\"/|)}\\]?+&]))";

/**
 * Uses the Regex to extract one or more Jira issue key(s) from the given commit messages.
 * Each key is returned only once, in the order of its first occurrence.
 *
 * @param commitMessages
 * @returns {*[]}
 */
function getJiraIssueKeys(commitMessages) {
    const retVal = new Set(); // removes duplicates, keeps the order of first occurrence
    for (const commitMessage of commitMessages) {
        const re = new RegExp(defaultPattern, "g"); // re-create due to stateful use
        let match;
        while ((match = re.exec(commitMessage)) !== null) {
            retVal.add(match[0]);
        }
    }
    return [...retVal];
}

module.exports = {
    getJiraIssueKeys: getJiraIssueKeys
};
