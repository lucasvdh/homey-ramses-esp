import { SCHEMES } from '../../lib/ramses/FanScheme.js';
import { VascoFlowCards } from '../../lib/homey/flows/VascoFlowCards.js';
import FanDriver from '../fan/driver.js';

/** Driver for the heat recovery units of Vasco. */
export default class VascoDriver extends FanDriver {
  get nameKey() {
    return 'vasco';
  }

  get brand() {
    return SCHEMES.vasco;
  }

  /**
   * The cards only a Vasco has. Those it shares with the ventilation unit are
   * registered by the driver of that one; this driver only fires them.
   * @param {import('../../lib/homey/flows/FlowCardSet.js').FlowManager} flow
   * @param {import('../../lib/utils.js').Logger} logger
   */
  createFlowCards(flow, logger) {
    return new VascoFlowCards(flow, logger, this.homey.i18n.getLanguage()).register();
  }
}
