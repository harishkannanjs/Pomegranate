import FlexCarousel from '../../docs/theme-carousel/FlexCarousel.upstream.tsx';

const placeholderItems = [
  { src: '/theme-previews/pomegranate.png', title: 'Pomegranate', subtitle: 'TUI · Active' },
  { src: '/theme-previews/catppuccin.png', title: 'Catppuccin', subtitle: 'Standard · Dark' },
  { src: '/theme-previews/gruvbox.png', title: 'Gruvbox', subtitle: 'Standard · Dark' },
  { src: '/theme-previews/solarized.png', title: 'Solarized', subtitle: 'Standard · Dark' },
  { src: '/theme-previews/tokyo-night.png', title: 'Tokyo Night', subtitle: 'Standard · Dark' },
  { src: '/theme-previews/nord.png', title: 'Nord', subtitle: 'Standard · Dark' },
  { src: '/theme-previews/dracula.png', title: 'Dracula', subtitle: 'Standard · Dark' },
];

export default function CarouselSpikeReact() {
  return (
    <div style={{ width: '100%', height: '560px', position: 'relative' }}>
      <FlexCarousel
        items={placeholderItems}
        preset="liquid"
        intro="rise"
        cardHeight={0.5}
        gap={12}
        squeeze={0.2}
        focusOnClick
        captions
        fit="natural"
        radius={0}
        lensWidth={0.74}
        lensHeight={1.18}
        tilt={62}
        roundness={1}
        bend={0.34}
        reach={0.38}
        curl="twist"
        dispersion={0.45}
        liquid={0}
        followCursor={false}
        autoplay={false}
        interval={4}
        captureWheel
      />
    </div>
  );
}
