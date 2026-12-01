import { registerEquipmentPanel } from '../../registry/equipmentRegistry';
import { Breadboard } from './Breadboard';
import { BufferBoard } from './BufferBoard';
import { Multimeter } from './Multimeter';
import { Oscilloscope } from './Oscilloscope';
import { PowerSupply } from './PowerSupply';
import { SignalGenerator } from './SignalGenerator';

registerEquipmentPanel('oscilloscope', Oscilloscope);
registerEquipmentPanel('signal-generator', SignalGenerator);
registerEquipmentPanel('power-supply', PowerSupply);
registerEquipmentPanel('buffer-board', BufferBoard);
registerEquipmentPanel('breadboard', Breadboard);
registerEquipmentPanel('multimeter', Multimeter);
