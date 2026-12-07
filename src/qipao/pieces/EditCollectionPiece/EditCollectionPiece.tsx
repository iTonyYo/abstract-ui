import {
  useState,
  useRef,
  useEffect,
  type Dispatch,
  type SetStateAction,
} from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import cn from 'classnames';

import PieceWindow, { type PieceWindowPosition } from 'components/PieceWindow';

import PaddingBox from 'layouts/PaddingBox';
import YGutter from 'layouts/YGutter';

import './EditCollectionPiece.css';

export interface EditableCollectionItem {
  userId?: string;
  collectionId?: string;
  visibleType?: string;
  title?: string;
  description?: string;
}

export interface RemoteSavePayload {
  type: 'title' | 'description';
  content: string;
  alertSaved: Dispatch<SetStateAction<boolean>>;
}

export interface EditCollectionPieceProps {
  positionInPieceOpenedHistory?: number;
  defaultPosition?: PieceWindowPosition;
  collectionIndex?: number;
  collections?: EditableCollectionItem[];
  remoteSave?: (payload: RemoteSavePayload) => void;
  closePieceLetItBePublic?: (position: number) => void;
}

const EditCollectionPiece = ({
  positionInPieceOpenedHistory = 0,
  defaultPosition = { x: 0, y: 0 },

  collectionIndex = 0,
  collections = [],

  remoteSave = () => {},
  closePieceLetItBePublic = () => {},
}: EditCollectionPieceProps) => {
  const currentCollection = collections[collectionIndex] ?? {
    title: '',
    description: '',
  };

  const [contentTitle, updateContentTitle] = useState(
    currentCollection.title ?? '',
  );
  const [contentDescription, updateContentDescription] = useState(
    currentCollection.description ?? '',
  );
  const [saved, alertSaved] = useState(false);

  const timeoutIptTitleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeoutIptDescriptionRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(
    () => () => {
      if (timeoutIptTitleRef.current !== null) {
        clearTimeout(timeoutIptTitleRef.current);
      }
      if (timeoutIptDescriptionRef.current !== null) {
        clearTimeout(timeoutIptDescriptionRef.current);
      }
    },
    [],
  );

  return (
    <PieceWindow
      w="616px"
      name="编辑清单"
      defaultPosition={defaultPosition}
      className="edit-collection-piece"
      onClose={() => {
        closePieceLetItBePublic(positionInPieceOpenedHistory);
      }}
    >
      <PaddingBox padding="0 88px">
        <YGutter height="18px" />
        <input
          placeholder="标题"
          onChange={(e) => {
            const val = e.currentTarget.value;
            if (timeoutIptTitleRef.current !== null) {
              clearTimeout(timeoutIptTitleRef.current);
            }

            updateContentTitle(val);

            timeoutIptTitleRef.current = setTimeout(() => {
              remoteSave({
                type: 'title',
                content: val,
                alertSaved,
              });
            }, 400);
          }}
          className="ipt-collection-title"
          value={contentTitle}
        />

        <YGutter height="38px" />
        <TextareaAutosize
          placeholder="描述一下..."
          onChange={(e) => {
            const val = e.currentTarget.value;
            if (timeoutIptDescriptionRef.current !== null) {
              clearTimeout(timeoutIptDescriptionRef.current);
            }

            updateContentDescription(val);

            timeoutIptDescriptionRef.current = setTimeout(() => {
              remoteSave({
                type: 'description',
                content: val,
                alertSaved,
              });
            }, 400);
          }}
          value={contentDescription}
          minRows={10}
          className="txt-collection-description"
        />
        <YGutter height="20px" />
      </PaddingBox>

      <span
        className={cn('alert-saved', {
          hide: !saved,
        })}
      >
        自动保存成功
      </span>
    </PieceWindow>
  );
};

export default EditCollectionPiece;
