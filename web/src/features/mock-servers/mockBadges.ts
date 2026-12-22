import type { MockFaultKind, SimulatorServiceMode, SpecMethod } from '@bhramastra/api-contracts';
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

export function statusTone(status: number): BadgeTone {
  if (status >= 500) return 'danger';
  if (status >= 400) return 'warning';
  if (status >= 200 && status < 300) return 'success';
  return 'neutral';
}

export function faultTone(fault: MockFaultKind): BadgeTone {
  if (fault === 'down' || fault === 'timeout') return 'danger';
  if (fault === 'degraded' || fault === 'delay') return 'warning';
  return 'neutral';
}

export function serviceModeTone(mode: SimulatorServiceMode): BadgeTone {
  switch (mode) {
    case 'healthy':
      return 'success';
    case 'slow':
    case 'degraded':
      return 'warning';
    case 'down':
    case 'timeout':
      return 'danger';
  }
}

export function serviceModeLabel(mode: SimulatorServiceMode): string {
  switch (mode) {
    case 'healthy':
      return 'Healthy';
    case 'slow':
      return 'Slow';
    case 'degraded':
      return 'Degraded';
    case 'down':
      return 'Down';
    case 'timeout':
      return 'Timeout';
  }
}
