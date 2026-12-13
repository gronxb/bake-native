import { Tooltip, TooltipTrigger, TooltipContent } from '../components/ui/tooltip';
import { Toggle } from '../components/ui/toggle';
import { Check } from 'lucide-react';
export function ReadToggle() {
  return (
    <Tooltip>
      <TooltipTrigger render={<Toggle aria-label="Mark as read" />}>
        <Check />
      </TooltipTrigger>
      <TooltipContent>Mark as read</TooltipContent>
    </Tooltip>
  );
}
