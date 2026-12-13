import { Aperture, Citrus, Flower2, Waves } from 'lucide-react';
import type { Project } from './projects';

const colors = {
  flower: 'bg-[#ffdbcb] text-[#a83621]',
  orbit: 'bg-[#e2d7ff] text-[#5937ab]',
  waves: 'bg-[#bfe9f2] text-[#14548c]',
  fruit: 'bg-[#ffeca4] text-[#8c4b08]',
};

export function Cover({ art }: Pick<Project, 'art'>) {
  return (
    <div aria-hidden="true" className={`flex size-14 shrink-0 items-center justify-center rounded-2xl ${colors[art]}`}>
      {art === 'flower' && <Flower2 size={32} />}
      {art === 'orbit' && <Aperture size={32} />}
      {art === 'waves' && <Waves size={32} />}
      {art === 'fruit' && <Citrus size={32} />}
    </div>
  );
}

export function Mark() {
  return (
    <div aria-hidden="true" className="flex shrink-0 flex-col">
      <div className="flex">
        <div className="size-10 rounded-tl-full rounded-br-full bg-[#b3efb5]" />
        <div className="size-10 rounded-t-full bg-[#ff8966]" />
      </div>
      <div className="flex">
        <div className="size-10 rounded-full bg-[#ffdb70]" />
        <div className="size-10 rounded-tr-full rounded-bl-full bg-[#bdacff]" />
      </div>
    </div>
  );
}
