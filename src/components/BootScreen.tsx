import React from 'react';
import { holdBootScreen } from '../lib/bootScreen';

/** Keeps the first-load screen from index.html up for as long as it is mounted. */
const BootScreen: React.FC = () => {
  React.useLayoutEffect(() => holdBootScreen(), []);
  return null;
};

export default BootScreen;
