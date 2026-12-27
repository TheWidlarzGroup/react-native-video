#import "RCTAirPlayButtonComponentView.h"

#import <AVKit/AVKit.h>

#import <react/renderer/components/RNCVideoViewSpec/ComponentDescriptors.h>
#import <react/renderer/components/RNCVideoViewSpec/EventEmitters.h>
#import <react/renderer/components/RNCVideoViewSpec/Props.h>
#import <react/renderer/components/RNCVideoViewSpec/RCTComponentViewHelpers.h>

#import <React/RCTConversions.h>
#import <React/RCTFabricComponentsPlugins.h>

using namespace facebook::react;

@interface RCTAirPlayButtonComponentView () <RCTRNCAirPlayButtonViewProtocol,
                                             AVRoutePickerViewDelegate>
@end

@implementation RCTAirPlayButtonComponentView {
  AVRoutePickerView *_picker;
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const RNCAirPlayButtonProps>();
    _props = defaultProps;

    _picker = [[AVRoutePickerView alloc] initWithFrame:frame];
    _picker.prioritizesVideoDevices = defaultProps->prioritizesVideoDevices;
    _picker.delegate = self;

    self.contentView = _picker;
  }

  return self;
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &oldViewProps =
      *std::static_pointer_cast<RNCAirPlayButtonProps const>(_props);
  const auto &newViewProps =
      *std::static_pointer_cast<RNCAirPlayButtonProps const>(props);

  // nil puts back the inherited tint color and the system's active color.
  if (oldViewProps.tintColor != newViewProps.tintColor) {
    _picker.tintColor = RCTUIColorFromSharedColor(newViewProps.tintColor);
  }

  if (oldViewProps.activeTintColor != newViewProps.activeTintColor) {
    _picker.activeTintColor =
        RCTUIColorFromSharedColor(newViewProps.activeTintColor);
  }

  if (oldViewProps.prioritizesVideoDevices !=
      newViewProps.prioritizesVideoDevices) {
    _picker.prioritizesVideoDevices = newViewProps.prioritizesVideoDevices;
  }

  [super updateProps:props oldProps:oldProps];
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

- (std::shared_ptr<const RNCAirPlayButtonEventEmitter>)airPlayEventEmitter {
  return std::dynamic_pointer_cast<const RNCAirPlayButtonEventEmitter>(
      _eventEmitter);
}

#pragma mark - AVRoutePickerViewDelegate

- (void)routePickerViewWillBeginPresentingRoutes:
    (AVRoutePickerView *)routePickerView {
  if (auto eventEmitter = [self airPlayEventEmitter]) {
    eventEmitter->onWillPresentRoutes({});
  }
}

- (void)routePickerViewDidEndPresentingRoutes:
    (AVRoutePickerView *)routePickerView {
  if (auto eventEmitter = [self airPlayEventEmitter]) {
    eventEmitter->onDidDismissRoutes({});
  }
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      RNCAirPlayButtonComponentDescriptor>();
}

Class<RCTComponentViewProtocol> RNCAirPlayButtonCls(void) {
  return RCTAirPlayButtonComponentView.class;
}

@end
