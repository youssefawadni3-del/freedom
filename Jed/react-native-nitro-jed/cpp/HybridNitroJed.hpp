#pragma once

#include "HybridNitroJedSpec.hpp"

namespace margelo::nitro::nitrojed {

class HybridNitroJed : public HybridNitroJedSpec {
public:
  HybridNitroJed() : HybridObject(TAG) {}

  double add(double a, double b) override{
    return a+b;
  };
};

}