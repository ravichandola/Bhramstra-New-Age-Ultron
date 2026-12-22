import type { SpecChangeSeverity, SpecIssueSeverity, SpecMethod } from '@bhramastra/api-contracts';
import type { BadgeTone } from '@bhramastra/ui';

export function methodToneClass(method: string): string {
  switch (method.toUpperCase() as SpecMethod) {
    case 'GET':
    case 'HEAD':
      return 'border-method-get/35 bg-method-get/12 text-method-get';
    case 'POST':
      return 'border-method-post/35 bg-method-post/12 text-method-post';
    case 'PUT':
      return 'border-method-put/35 bg-method-put/12 text-method-put';
    case 'PATCH':
      return 'border-method-patch/35 bg-method-patch/12 text-method-patch';
    case 'DELETE':
      return 'border-method-delete/35 bg-method-delete/12 text-method-delete';
    default:
      return 'border-line bg-card text-muted';
  }
}

export function issueTone(severity: SpecIssueSeverity): BadgeTone {
  if (severity === 'error') return 'danger';
  if (severity === 'warning') return 'warning';
  return 'neutral';
}

export function changeTone(severity: SpecChangeSeverity): BadgeTone {
  if (severity === 'breaking') return 'danger';
  if (severity === 'warning') return 'warning';
  return 'success';
}

export function changeLabel(severity: SpecChangeSeverity): string {
  if (severity === 'breaking') return 'Breaking';
  if (severity === 'warning') return 'Warning';
  return 'Non-breaking';
}
