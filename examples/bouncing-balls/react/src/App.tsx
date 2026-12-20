import { createRef, memo, useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import { Pressable, Text, View, type LayoutChangeEvent, type ViewRef } from '@bake-native/react';
import { animate, makeBall, move, steps } from '../../src/motion.js';
import '../../src/styles.css';

const INITIAL_COUNT =
  Number((globalThis as { __bakeInitialProps?: { ballCount?: number } }).__bakeInitialProps?.ballCount) ||
  Number(import.meta.env.VITE_BAKE_BALLS_COUNT) ||
  100;

function StateApp() {
  const [count, setCount] = useState(INITIAL_COUNT);
  const [seconds, setSeconds] = useState(0);
  const [rate, setRate] = useState<number | '—'>('—');
  const [stage, setStage] = useState({ width: 360, height: 640 });
  const balls = useMemo(() => Array.from({ length: count }, (_, id) => makeBall(id)), [count]);
  useEffect(() => animate(setSeconds, setRate), []);

  const circles: ReactElement[] = [];
  move(
    balls,
    stage.width,
    stage.height,
    seconds,
    (ball, x, y) => {
      circles.push(
        <View
          className="ball"
          key={ball.id}
          style={{
            width: ball.size,
            height: ball.size,
            borderRadius: ball.size / 2,
            backgroundColor: ball.color,
            transform: `translate(${x}px, ${y}px)`,
          }}
        />,
      );
    },
  );

  function layout({
    nativeEvent: {
      layout: { width, height },
    },
  }: LayoutChangeEvent) {
    setStage((previous) => (previous.width === width && previous.height === height ? previous : { width, height }));
  }

  function press(delta: number) {
    return (
      <Pressable key={delta} className="action" onPress={() => setCount((n) => Math.max(0, n + delta))}>
        {delta < 0 ? '−' + -delta : '+' + delta}
      </Pressable>
    );
  }

  return (
    <View className="field">
      <View className="stage" onLayout={layout}>
        {circles}
        <Text className="rate">{rate + ' rAF/s'}</Text>
      </View>
      <View className="controls">
        {steps.slice(0, 2).map(press)}
        <Text testID="ball-count" className="count">
          {count}
        </Text>
        {steps.slice(2).map(press)}
      </View>
    </View>
  );
}

type RefBall = ReturnType<typeof makeBall> & { view: RefObject<ViewRef | null>; start: string };

// A ball keeps its ref and its declared start while the count changes.
function resize(field: { width: number; height: number; balls: RefBall[] }, count: number) {
  field.balls = field.balls.slice(0, count);
  while (field.balls.length < count) {
    const ball = makeBall(field.balls.length);
    const x = ball.startX * (field.width - ball.size);
    const y = ball.startY * (field.height - ball.size);
    field.balls.push({ ...ball, view: createRef<ViewRef>(), start: `translate(${x}px, ${y}px)` });
  }
}

const RefRate = memo(function RefRate({ report }: { report: RefObject<(fps: number) => void> }) {
  const [rate, setRate] = useState<number | '—'>('—');
  useEffect(() => {
    report.current = setRate;
    return () => {
      report.current = () => {};
    };
  }, [report]);
  return <Text className="rate">{rate + ' rAF/s'}</Text>;
});

// VITE_BAKE_VIEW_REF=1 builds the ref variant. The style declares where a ball starts. Every later
// position is a write through its ref, which takes no render and no commit.
function RefApp() {
  const [field] = useState(() => {
    const field = { width: 360, height: 640, balls: [] as RefBall[] };
    resize(field, INITIAL_COUNT);
    return field;
  });
  const [count, setCount] = useState(INITIAL_COUNT);
  const rateReport = useRef<(fps: number) => void>(() => {});
  useEffect(
    () =>
      animate(
        (seconds) => {
          move(field.balls, field.width, field.height, seconds, (ball: RefBall, x: number, y: number) =>
            ball.view.current?.setTransform(x, y),
          );
        },
        (fps) => rateReport.current(fps),
      ),
    [],
  );

  function layout({
    nativeEvent: {
      layout: { width, height },
    },
  }: LayoutChangeEvent) {
    field.width = width;
    field.height = height;
  }

  function press(delta: number) {
    return (
      <Pressable
        key={delta}
        className="action"
        onPress={() => {
          resize(field, Math.max(0, field.balls.length + delta));
          setCount(field.balls.length);
        }}
      >
        {delta < 0 ? '−' + -delta : '+' + delta}
      </Pressable>
    );
  }

  return (
    <View className="field">
      <View className="stage" onLayout={layout}>
        {field.balls.map((ball) => (
          <View
            className="ball"
            key={ball.id}
            ref={ball.view}
            style={{
              width: ball.size,
              height: ball.size,
              borderRadius: ball.size / 2,
              backgroundColor: ball.color,
              transform: ball.start,
            }}
          />
        ))}
        <RefRate report={rateReport} />
      </View>
      <View className="controls">
        {steps.slice(0, 2).map(press)}
        <Text testID="ball-count" className="count">
          {count}
        </Text>
        {steps.slice(2).map(press)}
      </View>
    </View>
  );
}

export default import.meta.env.VITE_BAKE_VIEW_REF === '1' ? RefApp : StateApp;
