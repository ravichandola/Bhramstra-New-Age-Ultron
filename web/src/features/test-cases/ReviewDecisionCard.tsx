import { Button, Card, Field, Note, Textarea } from '@bhramastra/ui';
import { useState } from 'react';
import type { ReviewDecision } from '../../domain/testCase';
import { H3 } from '../../shared/layout';
import { message } from '../../shared/useLoad';

/** Approve, send back or reject. `onDecide` throws when the database refuses. */
export function ReviewDecisionCard({ onDecide }: { onDecide: (decision: ReviewDecision, comment: string | null) => Promise<void> }) {
  const [reviewComment, setReviewComment] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);

  const decide = async (decision: ReviewDecision) => {
    setReviewBusy(true);
    setReviewError(null);
    try {
      await onDecide(decision, reviewComment.trim() || null);
      setReviewComment('');
    } catch (err) {
      setReviewError(message(err));
    } finally {
      setReviewBusy(false);
    }
  };

  return (
    <Card as="section" data-testid="review-decision-card" className="flex flex-col gap-3">
      <h3 className={H3}>Review decision</h3>
      {reviewError && <Note tone="error" live="assertive">{reviewError}</Note>}
      <Field label="Review comment (required for send back or reject)" id="review-comment">
        <Textarea
          id="review-comment"
          data-testid="review-comment-input"
          rows={2}
          value={reviewComment}
          onChange={(e) => setReviewComment(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" data-testid="review-approve-btn" disabled={reviewBusy} onClick={() => void decide('approve')}>
          Approve
        </Button>
        <Button data-testid="review-send-back-btn" disabled={reviewBusy} onClick={() => void decide('send_back')}>
          Send back
        </Button>
        <Button data-testid="review-reject-btn" disabled={reviewBusy} onClick={() => void decide('reject')}>
          Reject
        </Button>
      </div>
    </Card>
  );
}
