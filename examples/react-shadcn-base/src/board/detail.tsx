import { Text, View } from '@bake-native/react';
import { ArrowLeft, Check, Undo2 } from 'lucide-react';
import { Card, CardTitle } from '../components/ui/card';
import { Message, MessageContent, MessageHeader } from '../components/ui/message';
import { Separator } from '../components/ui/separator';
import { Marker, MarkerContent } from '../components/ui/marker';
import { Cover } from './art';
import { Button as Action } from '../components/ui/button';
import type { Project } from './projects';

export function Detail({
  project,
  done,
  back,
  change,
}: {
  project: Project;
  done: boolean;
  back: () => void;
  change: () => void;
}) {
  return (
    <>
      <Action className="self-start" variant="outline" onClick={back}>
        <ArrowLeft />
        Back to projects
      </Action>
      <Card className="gap-5 p-5">
        <View className="flex flex-row items-center gap-3">
          <Cover art={project.art} />
          <View>
            <Text className="text-sm text-muted-foreground">{project.format}</Text>
            <CardTitle className="text-xl">{project.name}</CardTitle>
          </View>
        </View>
        <Separator />
        <Marker variant="separator">
          <MarkerContent>Studio notes</MarkerContent>
        </Marker>
        <Message>
          <MessageContent>
            <MessageHeader>{project.owner}</MessageHeader>
            <Text className="rounded-2xl rounded-tl-sm bg-accent p-4 text-accent-foreground">{project.note}</Text>
          </MessageContent>
        </Message>
        <Action size="lg" className="h-11" onClick={change}>
          {done ? <Undo2 /> : <Check />}
          {done ? 'Return to review' : 'Ship project'}
        </Action>
      </Card>
    </>
  );
}
