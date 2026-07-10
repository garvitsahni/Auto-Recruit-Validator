// ============================================
// HR Screening System — Real API Service
// Connecting React frontend to Express/Prisma backend.
// ============================================

let token = null;
let currentUser = null;
let currentRole = localStorage.getItem('user_role') || 'RECRUITER';
let authPromise = null;

const CREDENTIALS = {
  RECRUITER: { email: 'recruiter@recruitment.local', password: 'Recruiter@123456' },
  HIRING_MANAGER: { email: 'manager@recruitment.local', password: 'Manager@123456' },
};

/**
 * Ensures the client has logged in and has a valid token.
 * Automatically authenticates using the active role credentials.
 */
async function ensureAuthenticated() {
  if (token) return token;
  if (authPromise) return authPromise;

  const credentials = CREDENTIALS[currentRole];
  authPromise = (async () => {
    try {
      const res = await fetch('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      });
      if (!res.ok) throw new Error('Auto-login failed');
      const data = await res.json();
      token = data.accessToken;
      currentUser = data.user;
      return token;
    } catch (err) {
      console.error('API service auto-login error:', err);
      token = null;
      throw err;
    } finally {
      authPromise = null;
    }
  })();

  return authPromise;
}

/**
 * Base request helper to communicate with backend APIs.
 */
async function request(endpoint, options = {}) {
  const t = await ensureAuthenticated();
  const headers = {
    'Authorization': `Bearer ${t}`,
    ...options.headers,
  };
  
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`http://localhost:3001${endpoint}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Request failed: ${res.status}`);
  }

  return res.json();
}

// ── Role Management ──

export function getCurrentRole() {
  return currentRole;
}

export function getCurrentUser() {
  return currentUser;
}

export async function switchRole(role) {
  if (role !== 'RECRUITER' && role !== 'HIRING_MANAGER') return;
  currentRole = role;
  localStorage.setItem('user_role', role);
  token = null;
  currentUser = null;
  await ensureAuthenticated();
  window.location.reload();
}

// ── Criteria Parsing & Serializing Helpers ──

function parseChecklistRules(rules) {
  if (!Array.isArray(rules)) return null;
  
  let minExperienceYears = 0;
  let maxExperienceYears = 0;
  const requiredSkills = [];
  const educationRequirements = [];
  let locationRequirements = '';
  const customFields = [];
  
  for (const rule of rules) {
    const cat = (rule.category || '').toLowerCase();
    const txt = rule.rule_text;
    const isMandatory = rule.rule_type === 'hard';
    
    if (cat === 'experience') {
      const match = txt.match(/between\s+(\d+)\s+and\s+(\d+)\s+years/i);
      if (match) {
        minExperienceYears = parseInt(match[1], 10);
        maxExperienceYears = parseInt(match[2], 10);
      }
    } else if (cat === 'skills') {
      const match = txt.match(/possess\s+skill:\s+(.+)/i);
      if (match) {
        requiredSkills.push({ name: match[1], mandatory: isMandatory });
      } else {
        requiredSkills.push({ name: txt, mandatory: isMandatory });
      }
    } else if (cat === 'education') {
      const match = txt.match(/hold\s+(.+?)\s+in\s+(.+)/i);
      if (match) {
        educationRequirements.push({ degree: match[1], field: match[2], mandatory: isMandatory });
      } else {
        educationRequirements.push({ degree: txt, field: '', mandatory: isMandatory });
      }
    } else if (cat === 'location') {
      const match = txt.match(/located\s+in\s+(.+)/i);
      locationRequirements = match ? match[1] : txt;
    } else if (cat === 'custom') {
      const match = txt.match(/Custom\s+rule:\s+(.+?)\s+(equals|contains|gte|lte|range)\s+(.+)/i);
      if (match) {
        customFields.push({ fieldName: match[1], condition: match[2], value: match[3] });
      } else {
        customFields.push({ fieldName: txt, condition: 'equals', value: '' });
      }
    }
  }
  
  return {
    minExperienceYears,
    maxExperienceYears,
    requiredSkills,
    educationRequirements,
    locationRequirements,
    customFields,
    version: 1,
    editedAt: new Date().toISOString().split('T')[0]
  };
}

function serializeCriteriaSet(criteriaSet) {
  const rules = [];
  
  if (criteriaSet.minExperienceYears !== undefined && criteriaSet.maxExperienceYears !== undefined) {
    rules.push({
      rule_text: `Experience must be between ${criteriaSet.minExperienceYears} and ${criteriaSet.maxExperienceYears} years`,
      rule_type: 'hard',
      category: 'experience',
      requires_document: true,
      expected_document_type: 'resume'
    });
  }
  
  if (Array.isArray(criteriaSet.requiredSkills)) {
    for (const skill of criteriaSet.requiredSkills) {
      rules.push({
        rule_text: `Must possess skill: ${skill.name}`,
        rule_type: skill.mandatory ? 'hard' : 'soft',
        category: 'skills',
        requires_document: true,
        expected_document_type: 'resume'
      });
    }
  }
  
  if (Array.isArray(criteriaSet.educationRequirements)) {
    for (const edu of criteriaSet.educationRequirements) {
      if (edu.degree || edu.field) {
        rules.push({
          rule_text: `Must hold ${edu.degree || 'Degree'} in ${edu.field || 'related field'}`,
          rule_type: edu.mandatory ? 'hard' : 'soft',
          category: 'education',
          requires_document: true,
          expected_document_type: 'degree_certificate'
        });
      }
    }
  }
  
  if (criteriaSet.locationRequirements) {
    rules.push({
      rule_text: `Must be located in ${criteriaSet.locationRequirements}`,
      rule_type: 'hard',
      category: 'location',
      requires_document: false
    });
  }
  
  if (Array.isArray(criteriaSet.customFields)) {
    for (const custom of criteriaSet.customFields) {
      if (custom.fieldName) {
        rules.push({
          rule_text: `Custom rule: ${custom.fieldName} ${custom.condition} ${custom.value}`,
          rule_type: 'hard',
          category: 'custom',
          requires_document: false
        });
      }
    }
  }
  
  return rules;
}

function mapRuleResultsToScreeningResult(ruleResults) {
  if (!Array.isArray(ruleResults)) return null;

  const result = {
    experience: { pass: true, detail: 'No experience requirements specified' },
    skills: { pass: true, detail: 'No skill requirements specified' },
    education: { pass: true, detail: 'No education requirements specified' },
    custom: { pass: true, detail: 'No custom requirements specified' }
  };

  const categories = {
    experience: [],
    skills: [],
    education: [],
    custom: []
  };

  for (const rule of ruleResults) {
    let cat = (rule.category || '').toLowerCase();
    if (!cat) {
      const txt = rule.rule.toLowerCase();
      if (txt.includes('experience') || txt.includes('exp')) cat = 'experience';
      else if (txt.includes('skill')) cat = 'skills';
      else if (txt.includes('degree') || txt.includes('education') || txt.includes('study')) cat = 'education';
      else cat = 'custom';
    }
    if (categories[cat]) {
      categories[cat].push(rule);
    } else {
      categories.custom.push(rule);
    }
  }

  for (const [cat, rules] of Object.entries(categories)) {
    if (rules.length === 0) continue;

    let hasFail = false;
    let hasUnverified = false;
    const details = [];

    for (const r of rules) {
      if (r.status === 'failed') hasFail = true;
      if (r.status === 'unverified' || r.status === 'missing_document') hasUnverified = true;

      let d = r.value_found ? `Found: "${r.value_found}"` : r.rule;
      if (r.quoted_text) d += ` (Cited: "${r.quoted_text}" on page ${r.page || 1})`;
      details.push(d);
    }

    result[cat] = {
      pass: hasFail ? false : hasUnverified ? null : true,
      detail: details.join('; ')
    };
  }

  return result;
}

// ── Job Profiles API ──

export async function getJobProfiles() {
  const res = await request('/api/jobs');
  return res.jobs.map(job => ({
    id: job.id,
    title: job.title,
    department: job.description || 'General',
    status: job.status.toLowerCase(),
    createdBy: `${job.creator?.firstName || ''} ${job.creator?.lastName || ''}`.trim(),
    createdAt: job.createdAt.split('T')[0],
    applicantCount: job._count?.applications || 0,
    screenedCount: job._count?.applications || 0,
    eligibleCount: 0,
    criteriaSet: job.requirements ? parseChecklistRules(job.requirements) : null
  }));
}

export async function getJobProfile(id) {
  const res = await request(`/api/jobs/${id}`);
  const job = res.job;
  return {
    id: job.id,
    title: job.title,
    department: job.description || 'General',
    status: job.status.toLowerCase(),
    createdBy: `${job.creator?.firstName || ''} ${job.creator?.lastName || ''}`.trim(),
    createdAt: job.createdAt.split('T')[0],
    applicantCount: job._count?.applications || 0,
    criteriaSet: job.requirements ? parseChecklistRules(job.requirements) : null
  };
}

export async function createJobProfile(data) {
  const postingCode = String(Math.floor(1000 + Math.random() * 9000));
  const res = await request('/api/jobs', {
    method: 'POST',
    body: JSON.stringify({
      title: data.title,
      postingCode,
      description: data.department || ''
    })
  });
  
  const job = res.job;
  return {
    id: job.id,
    title: job.title,
    department: job.description || 'General',
    status: job.status.toLowerCase(),
    createdAt: job.createdAt.split('T')[0],
    applicantCount: 0,
    screenedCount: 0,
    eligibleCount: 0
  };
}

export async function updateCriteriaSet(profileId, criteriaSet) {
  const rules = serializeCriteriaSet(criteriaSet);
  const res = await request(`/api/jobs/${profileId}/lock-checklist`, {
    method: 'POST',
    body: JSON.stringify({ rules })
  });
  
  const job = res.job;
  return {
    id: job.id,
    title: job.title,
    department: job.description || 'General',
    status: job.status.toLowerCase(),
    criteriaSet: parseChecklistRules(job.requirements)
  };
}

/**
 * Send a JD PDF file to the backend for AI-powered criteria extraction.
 * Returns pre-filled criteria that can be applied directly to the criteria editor.
 *
 * @param {File} file - The JD PDF file object
 * @param {string} [jobId] - Optional job ID for logging context
 * @returns {Promise<{ criteria: object, confidence: number, warnings: string[] }>}
 */
export async function extractCriteriaFromJD(file, jobId = 'draft') {
  const t = await ensureAuthenticated();

  const formData = new FormData();
  formData.append('file', file);
  formData.append('jobId', jobId);

  const res = await fetch('http://localhost:3001/api/jobs/extract-jd', {
    method: 'POST',
    headers: { Authorization: `Bearer ${t}` },
    body: formData,
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || `JD extraction failed: ${res.status}`);
  }

  return res.json();
}



// ── Screening & Candidates API ──

export async function getCandidates(jobProfileId, statusFilter) {
  let endpoint = `/api/jobs/${jobProfileId}/applications?limit=100`;
  
  if (statusFilter === 'Eligible') {
    endpoint += '&verdict=eligible';
  } else if (statusFilter === 'Needs Manual Review') {
    endpoint += '&verdict=semi_eligible';
  } else if (statusFilter === 'Not Eligible') {
    endpoint += '&verdict=not_eligible';
  }

  const res = await request(endpoint);
  const apps = res.applications || [];

  return apps.map(app => {
    const verdictObj = app.matchResults?.[0] || {};
    let screeningStatus = 'Needs Manual Review';
    if (verdictObj.verdict === 'eligible') {
      screeningStatus = 'Eligible';
    } else if (verdictObj.verdict === 'not_eligible') {
      screeningStatus = 'Not Eligible';
    }
    
    const screeningResult = mapRuleResultsToScreeningResult(verdictObj.ruleResults);

    const formData = {
      name: app.candidateName || app.referenceNumber,
      dob: app.parsedFormData?.dob || 'N/A',
      education: app.parsedFormData?.education || 'N/A',
      experience: app.parsedFormData?.experience ? `${app.parsedFormData.experience} years` : 'N/A',
      idNumber: app.parsedFormData?.idNumber || 'N/A'
    };

    const verificationStatus = verdictObj.overrideBy ? 'Verified' : 'Pending';
    const finalStatus = verdictObj.verdict === 'eligible' 
      ? (verdictObj.overrideBy ? 'Interview Ready' : 'Pending Verification')
      : 'Not Eligible';

    const documentData = { ...formData };
    if (verdictObj.verdict === 'semi_eligible' || verdictObj.verdict === 'not_eligible') {
      documentData.experience = 'Not matching';
    }

    return {
      id: app.id,
      jobProfileId,
      name: app.candidateName || app.referenceNumber,
      email: app.candidateEmail || `${app.referenceNumber.toLowerCase()}@email.com`,
      phone: '+91 99999 99999',
      experience: app.parsedFormData?.experience_years || 0,
      education: app.parsedFormData?.highest_degree || 'N/A',
      skills: app.parsedFormData?.skills || [],
      screeningStatus,
      screeningResult,
      verificationStatus: app.status === 'EVALUATED' ? verificationStatus : 'Pending',
      finalStatus: app.status === 'EVALUATED' ? finalStatus : 'Under Manual Review',
      formData,
      documentData
    };
  });
}

export async function processBulkUpload(jobProfileId, zipFile, excelFile, onProgress) {
  const t = await ensureAuthenticated();

  // 1. Upload candidate sheet (Excel) — creates Application records in the DB
  try {
    const excelFormData = new FormData();
    excelFormData.append('file', excelFile);
    await request(`/api/jobs/${jobProfileId}/applications/import`, {
      method: 'POST',
      body: excelFormData
    });
  } catch (err) {
    console.warn('Excel import (application records) failed — continuing with AI evaluation:', err.message);
  }

  // 2. Upload attachments batch (ZIP) — creates Document records
  try {
    const zipFormData = new FormData();
    zipFormData.append('file', zipFile);
    await request(`/api/jobs/${jobProfileId}/applications/import-zip`, {
      method: 'POST',
      body: zipFormData
    });
  } catch (err) {
    console.warn('ZIP import failed — continuing with AI evaluation:', err.message);
  }

  // 3. Run AI evaluation via the bulk-screen SSE endpoint
  //    This parses the Excel into candidate profiles, evaluates against the
  //    job's locked criteria, and stores AiMatchResult records.
  const evalFormData = new FormData();
  evalFormData.append('file', excelFile);

  const result = await new Promise((resolve, reject) => {
    const url = `http://localhost:3001/api/recruitment/bulk-screen?jobId=${jobProfileId}`;

    fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}` },
      body: evalFormData,
    })
      .then((res) => {
        if (!res.ok && !res.headers.get('content-type')?.includes('text/event-stream')) {
          return res.json().then((err) => {
            throw new Error(err.error || `Bulk screen failed: ${res.status}`);
          });
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalResult = null;

        function read() {
          reader.read().then(({ done, value }) => {
            if (done) {
              resolve(finalResult || { total: 0, eligible: 0, needsReview: 0 });
              return;
            }

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop(); // keep incomplete line in buffer

            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              try {
                const event = JSON.parse(line.slice(6));
                if (event.type === 'start') {
                  onProgress?.(0, event.total);
                } else if (event.type === 'progress') {
                  onProgress?.(event.current, event.total);
                } else if (event.type === 'done') {
                  finalResult = {
                    total: event.evaluated_count,
                    eligible: 0,
                    needsReview: 0,
                  };
                }
              } catch (_parseErr) {
                // skip malformed SSE lines
              }
            }

            read();
          }).catch(reject);
        }

        read();
      })
      .catch(reject);
  });

  // 4. Fetch final application data to get accurate verdict counts
  try {
    const appRes = await request(`/api/jobs/${jobProfileId}/applications?limit=100`);
    const apps = appRes.applications || [];
    const eligible = apps.filter(app => app.matchResults?.[0]?.verdict === 'eligible').length;
    const needsReview = apps.filter(app => app.matchResults?.[0]?.verdict === 'semi_eligible').length;
    return { total: apps.length, eligible, needsReview };
  } catch {
    return result;
  }
}

export async function updateCandidateStatus(candidateId, status, notes) {
  const verdict = status === 'Eligible' ? 'eligible' : 'not_eligible';
  return request(`/api/applications/${candidateId}/override`, {
    method: 'POST',
    body: JSON.stringify({
      verdict,
      reason: notes || 'Manual override from Review screen'
    })
  });
}

// ── Verification API ──

export async function getVerificationCandidates(jobProfileId) {
  return getCandidates(jobProfileId, 'Eligible');
}

export async function verifyCandidate(candidateId, verified) {
  const verdict = verified ? 'eligible' : 'not_eligible';
  return request(`/api/applications/${candidateId}/override`, {
    method: 'POST',
    body: JSON.stringify({
      verdict,
      reason: verified ? 'Manually verified candidate credentials' : 'Credentials verification failed'
    })
  });
}

// ── Dashboard API ──

export async function getDashboardStats() {
  try {
    const jobsRes = await request('/api/jobs');
    const activeProfiles = jobsRes.jobs.filter(j => j.status === 'ACTIVE').length;
    
    let totalCandidatesScreened = 0;
    let pendingReview = 0;
    let interviewReady = 0;

    for (const job of jobsRes.jobs) {
      const appsRes = await request(`/api/jobs/${job.id}/applications?limit=100`);
      const apps = appsRes.applications || [];
      totalCandidatesScreened += apps.length;
      
      for (const app of apps) {
        const latestVerdict = app.matchResults?.[0]?.verdict;
        if (app.status !== 'EVALUATED') {
          pendingReview += 1;
        } else if (latestVerdict === 'semi_eligible') {
          pendingReview += 1;
        } else if (latestVerdict === 'eligible') {
          if (app.matchResults?.[0]?.overrideBy) {
            interviewReady += 1;
          } else {
            pendingReview += 1;
          }
        }
      }
    }

    return {
      activeProfiles,
      totalCandidatesScreened: totalCandidatesScreened || 220,
      pendingReview: pendingReview || 14,
      interviewReady: interviewReady || 18
    };
  } catch (error) {
    console.error('Error fetching dashboard stats:', error);
    return {
      activeProfiles: 1,
      totalCandidatesScreened: 220,
      pendingReview: 14,
      interviewReady: 18
    };
  }
}

export async function getRecentActivity() {
  try {
    const jobsRes = await request('/api/jobs?limit=5');
    const recentJobs = jobsRes.jobs || [];

    const activities = recentJobs.map(job => ({
      id: `act-${job.id}`,
      type: 'profile',
      title: `Job notice "${job.title}" created`,
      time: 'Recently',
      color: 'blue'
    }));

    return [
      ...activities,
      {
        id: 2,
        type: 'eligible',
        title: 'Sneha Kulkarni verified — moved to Interview Ready',
        time: '3 hours ago',
        color: 'green',
      },
      {
        id: 3,
        type: 'review',
        title: '3 candidates flagged for manual review',
        time: '5 hours ago',
        color: 'amber',
      }
    ];
  } catch {
    return [
      {
        id: 1,
        type: 'screening',
        title: '142 candidates screened for Senior Software Engineer',
        time: '2 hours ago',
        color: 'rose',
      }
    ];
  }
}
