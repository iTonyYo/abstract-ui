import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import cn from 'classnames';

import join from 'utilities/join';
import isEmpty from 'utilities/isEmpty';

import SingleLineText from 'kits/SingleLineText';

import Expanded2ColsLayout from 'layouts/Expanded2ColsLayout';
import InlineXyCenter from 'layouts/InlineXyCenter';
import PaddingBox from 'layouts/PaddingBox';
import XyCenter from 'layouts/XyCenter';
import YGutter from 'layouts/YGutter';

import ExpandedBlockRadioChoice from 'components/ExpandedBlockRadioChoice';
import FieldLabel from 'components/FieldLabel';
import RoundCornerExpandedMask from 'components/RoundCornerExpandedMask';
import ExpandedBlockRadioGroup from 'components/ExpandedBlockRadioGroup';
import InputGroupSingleChar from 'components/InputGroupSingleChar';
import PieceWindow, { type PieceWindowPosition } from 'components/PieceWindow';
import TiledPanel from 'components/TiledPanel';

import './LetItBePublicPiece.css';

export type CollectionVisibleType =
  'private' | 'public' | 'public-with-password' | (string & {});

export interface ShareableCollectionItem {
  userId: string;
  collectionId: string;
  visibleType: CollectionVisibleType;
  title: string;
}

export interface UpdateCollectionVisibleTypePayload {
  pivot: number;
  collectionId?: string;
  visibleType?: CollectionVisibleType;
  modificationDetails?: {
    visibleType: CollectionVisibleType;
  };
  cb?: () => void;
}

export interface LetItBePublicPieceProps {
  positionInPieceOpenedHistory?: number;
  defaultPosition?: PieceWindowPosition;
  collectionIndex?: number;
  collections?: ShareableCollectionItem[];
  host?: string;
  code?: string;
  closePieceLetItBePublic?: (position: number) => void;
  updateCollectionVisibleType?: (
    payload: UpdateCollectionVisibleTypePayload,
  ) => void;
}

async function copyText(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 回退到 DOM 选择复制
    }
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  }
}

const LetItBePublicPiece = ({
  positionInPieceOpenedHistory = 0,

  defaultPosition = { x: 0, y: 0 },

  collectionIndex = 0,
  collections = [],
  host = '',
  code = '',

  closePieceLetItBePublic = () => {},
  updateCollectionVisibleType = () => {},
}: LetItBePublicPieceProps) => {
  const currentCollection: ShareableCollectionItem = collections[
    collectionIndex
  ] ?? {
    userId: '',
    collectionId: '',
    visibleType: 'private',
    title: '',
  };

  const [accessCodeSetupPanelVisible, toggleAccessCodeSetupPanelVisible] =
    useState(false);

  const [accessCode, updateAccessCode] = useState(code);
  const [sharedStateUI, updateSharedStateUI] = useState<CollectionVisibleType>(
    currentCollection.visibleType,
  );

  const publicUrl = getPublicUrl({
    host,
    userId: currentCollection.userId,
    collectionId: currentCollection.collectionId,
  });

  return (
    <PieceWindow
      w="280px"
      name={currentCollection.title}
      defaultPosition={defaultPosition}
      className="let-it-be-public-piece"
      onClose={() => {
        closePieceLetItBePublic(positionInPieceOpenedHistory);
      }}
    >
      <div
        className={cn('setup-access-code', {
          hide: !accessCodeSetupPanelVisible,
        })}
      >
        <TiledPanel
          className="overlay"
          onClick={() => toggleAccessCodeSetupPanelVisible(false)}
        />

        <XyCenter className="main">
          <h6>输入访问码</h6>
          <YGutter height="15px" />
          <InputGroupSingleChar
            inputClass="ipt-single-char-customized"
            charCount={4}
            width={164}
            gap={8}
            then={({ value, actions: { reset } }) => {
              updateCollectionVisibleType({
                pivot: collectionIndex,
                visibleType: 'public-with-password',
              });

              updateSharedStateUI('public-with-password');
              updateAccessCode(join(value.split(''), ''));
              toggleAccessCodeSetupPanelVisible(false);

              // 请求服务器的代码可以放在这里...

              setTimeout(() => {
                reset();
              }, 0);
            }}
          />
        </XyCenter>
      </div>

      <YGutter height="25px" />
      <PaddingBox padding="0 30px">
        <div
          className="clearfix qrcode"
          style={{
            width: '220px',
            height: '220px',
            backgroundColor: '#363636',
            borderRadius: '3px',
            position: 'relative',
          }}
        >
          <XyCenter>
            <QRCodeSVG
              bgColor="#363636"
              fgColor="#fff"
              level="H"
              size={220 - 15 * 2}
              value={publicUrl}
            />
          </XyCenter>
        </div>
      </PaddingBox>

      <YGutter height="15px" />
      <PaddingBox padding="0 30px">
        <RoundCornerExpandedMask radius="3px">
          <Expanded2ColsLayout split={0.65}>
            <div className="unselectable public-url">
              <PaddingBox padding="0 11px" className="y-center">
                <SingleLineText size="12px">{publicUrl}</SingleLineText>
              </PaddingBox>
            </div>

            <button
              type="button"
              className="unselectable btn-copy"
              onClick={() => {
                void copyText(publicUrl);
              }}
            >
              <InlineXyCenter>复制链接</InlineXyCenter>
            </button>
          </Expanded2ColsLayout>
        </RoundCornerExpandedMask>
      </PaddingBox>

      <YGutter height="25px" />
      <PaddingBox padding="0 30px">
        <FieldLabel className="col-access-permission">当前访问权限</FieldLabel>
      </PaddingBox>

      <YGutter height="5px" />
      <PaddingBox padding="0 30px">
        <ExpandedBlockRadioGroup selected={sharedStateUI}>
          <ExpandedBlockRadioChoice
            value="private"
            onClick={() => {
              if (sharedStateUI === 'public-with-password') {
                updateAccessCode('');
              }

              updateCollectionVisibleType({
                pivot: collectionIndex,
                collectionId: currentCollection.collectionId,
                modificationDetails: {
                  visibleType: 'private',
                },
                cb: () => {
                  updateSharedStateUI('private');
                },
              });
            }}
          >
            私密
          </ExpandedBlockRadioChoice>

          <ExpandedBlockRadioChoice
            value="public"
            onClick={() => {
              if (sharedStateUI === 'public-with-password') {
                updateAccessCode('');
              }

              updateCollectionVisibleType({
                pivot: collectionIndex,
                collectionId: currentCollection.collectionId,
                modificationDetails: {
                  visibleType: 'public',
                },
                cb: () => {
                  updateSharedStateUI('public');
                },
              });
            }}
          >
            公开
          </ExpandedBlockRadioChoice>

          <ExpandedBlockRadioChoice
            value="public-with-password"
            aria-disabled="true"
            tabIndex={-1}
            onClick={() => {
              // Access-code setup panel not yet enabled.
            }}
          >
            {`访问码${!isEmpty(accessCode) ? `：${accessCode}` : ''}`}
          </ExpandedBlockRadioChoice>
        </ExpandedBlockRadioGroup>
      </PaddingBox>

      <YGutter height="30px" />
    </PieceWindow>
  );
};

function getPublicUrl({
  host,
  userId,
  collectionId,
}: {
  host: string;
  userId: string;
  collectionId: string;
}): string {
  return `${host}/collection/${userId}/${collectionId}`;
}

export default LetItBePublicPiece;
