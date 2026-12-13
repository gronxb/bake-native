import {
  Questionnaire,
  QuestionnaireItem,
  QuestionnaireTitle,
  QuestionnaireChoices,
  QuestionnaireChoice,
  QuestionnaireActions,
  QuestionnaireSubmit,
} from '../components/ui/questionnaire';
import { colors } from './palette-options';

export function Poll({ vote }: { vote: (color: string) => void }) {
  return (
    <Questionnaire
      onSubmit={(event) => {
        event.preventDefault();
        vote(String(new FormData(event.currentTarget).get('palette')));
      }}
    >
      <QuestionnaireItem name="palette" required>
        <QuestionnaireTitle>Pick a palette</QuestionnaireTitle>
        <QuestionnaireChoices>
          {colors.map((color) => (
            <QuestionnaireChoice key={color} value={color}>
              {color}
            </QuestionnaireChoice>
          ))}
        </QuestionnaireChoices>
      </QuestionnaireItem>
      <QuestionnaireActions>
        <QuestionnaireSubmit>Vote</QuestionnaireSubmit>
      </QuestionnaireActions>
    </Questionnaire>
  );
}
