export interface BrickCoverData {
  width: string;
  height: string;
  src: string;
}

export interface BrickData {
  cover?: BrickCoverData | string;
  title?: string;
  description?: string;
  sturl?: string;
}

const collections: BrickData[] = [
  {
    cover: {
      width: '228px',
      height: '228px',
      src: 'https://picsum.photos/256',
    },
    title: 'C / C++ 开发环境',
    description:
      '编写一个应用的静态版本时，往往要编写大量代码，而不需要考虑太多交互细节。',
    sturl: 'https://qipao.app',
  },
  {
    cover: {
      width: '228px',
      height: '228px',
      src: 'https://picsum.photos/256',
    },
    title: '',
    description: '1234567890',
    sturl: 'https://qipao.app',
  },
  {
    cover: '',
    title: 'C / C++ 开发环境',
    description: '1234567890',
    sturl: 'https://qipao.app',
  },
  {
    cover: {
      width: '228px',
      height: '228px',
      src: 'https://picsum.photos/256',
    },
    title: 'C / C++ 开发环境',
    description: '',
    sturl: 'https://qipao.app',
  },
  {
    cover: '',
    title: 'C / C++ 开发环境',
    description: '',
    sturl: 'https://qipao.app',
  },
  {
    cover: {
      width: '228px',
      height: '228px',
      src: 'https://picsum.photos/256',
    },
    title: '',
    description: '',
    sturl: 'https://qipao.app',
  },
  {
    cover: '',
    title: '',
    description:
      '编写一个应用的静态版本时，往往要编写大量代码，而不需要考虑太多交互细节。',
    sturl: 'https://qipao.app',
  },
  {
    cover: {
      width: '228px',
      height: '228px',
      src: 'https://picsum.photos/256',
    },
    title: 'C / C++ 开发环境',
    description: '1234567890',
    sturl: 'https://qipao.app',
  },
  {
    cover: {
      width: '228px',
      height: '228px',
      src: 'https://picsum.photos/256',
    },
    title: 'C / C++ 开发环境',
    description: '1234567890',
    sturl: 'https://qipao.app',
  },
  {
    cover: {
      width: '228px',
      height: '228px',
      src: 'https://picsum.photos/256',
    },
    title: 'C / C++ 开发环境',
    description: '1234567890',
    sturl: 'https://qipao.app',
  },
  {
    cover: {
      width: '228px',
      height: '228px',
      src: 'https://picsum.photos/256',
    },
    title: 'C / C++ 开发环境',
    description: '1234567890',
    sturl: 'https://qipao.app',
  },
];

export default collections;
