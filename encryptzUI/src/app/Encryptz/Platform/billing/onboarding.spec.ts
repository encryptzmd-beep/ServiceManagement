import { OnboardingTrialRow, onboardingSteps } from '../platform-api';

describe('trials: getting started', () => {
  it('shows the five steps in order with what is done', () => {
    const row = { logoAndDetails: true, hasBranch: true, hasUser: false, hasCatalogue: false, hasFirstWork: true } as OnboardingTrialRow;
    const steps = onboardingSteps(row);
    expect(steps.map(s => s.label)).toEqual(['Logo and details', 'First branch', 'A colleague invited', 'A product or technician', 'First job or sales order']);
    expect(steps.filter(s => s.done).length).toBe(3);
  });
});
