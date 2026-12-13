export interface StudentFacts {
  branch: string;
  cgpa: number;
  backlogs: number;
}

export interface JobCriteria {
  min_cgpa: number;
  max_backlogs: number;
  allowed_branches: string[]; // empty = all branches allowed
}

export interface CriterionResult {
  criterion: 'cgpa' | 'backlogs' | 'branch';
  passed: boolean;
  message: string;
}

export interface EligibilityVerdict {
  eligible: boolean;
  summary: string;
  criteria: CriterionResult[];
}

/**
 * Pure function: same inputs always give the same verdict, so it is trivial to
 * unit test and is the single source of truth used by the job list, the apply
 * endpoint and the eligibility-preview endpoint.
 */
export function evaluateEligibility(student: StudentFacts, job: JobCriteria): EligibilityVerdict {
  const criteria: CriterionResult[] = [];

  const cgpaOk = student.cgpa >= job.min_cgpa;
  criteria.push({
    criterion: 'cgpa',
    passed: cgpaOk,
    message: cgpaOk
      ? `Your CGPA ${student.cgpa.toFixed(2)} meets the minimum of ${job.min_cgpa.toFixed(2)}.`
      : `Your CGPA ${student.cgpa.toFixed(2)} is below the required ${job.min_cgpa.toFixed(2)} ` +
        `(short by ${(job.min_cgpa - student.cgpa).toFixed(2)}).`,
  });

  const backlogsOk = student.backlogs <= job.max_backlogs;
  criteria.push({
    criterion: 'backlogs',
    passed: backlogsOk,
    message: backlogsOk
      ? `You have ${student.backlogs} active backlog(s); up to ${job.max_backlogs} allowed.`
      : `You have ${student.backlogs} active backlog(s) but at most ${job.max_backlogs} are allowed.`,
  });

  const normalized = job.allowed_branches.map((b) => b.trim().toLowerCase());
  const branchOk = normalized.length === 0 || normalized.includes(student.branch.trim().toLowerCase());
  criteria.push({
    criterion: 'branch',
    passed: branchOk,
    message: branchOk
      ? normalized.length === 0
        ? 'Open to all branches.'
        : `Your branch (${student.branch}) is eligible.`
      : `Open only to ${job.allowed_branches.join(', ')}; your branch is ${student.branch}.`,
  });

  const failed = criteria.filter((c) => !c.passed);
  const eligible = failed.length === 0;
  return {
    eligible,
    criteria,
    summary: eligible
      ? 'You are eligible to apply.'
      : `Not eligible: ${failed.map((f) => f.message).join(' ')}`,
  };
}
